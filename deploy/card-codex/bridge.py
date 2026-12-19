#!/usr/bin/env python3
"""Private Radio MTS bridge to Codex App Server over stdin/stdout."""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import queue
import re
import shutil
import subprocess
import threading
import time
import uuid
from urllib.parse import urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


MAX_IMAGE = 3 * 1024 * 1024
MAX_EVENT = 16 * 1024 * 1024
MAX_CONCURRENCY = 30
RESULT_TTL = 900
RECORD_TTL = 3600
QUOTA_TTL = 30
DEVICE_URL = "https://auth.openai.com/codex/device"
IDENTIFIER = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
THREAD_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
OWNER = re.compile(r"[0-9a-f]{64}")
CODE = re.compile(r"[A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8}){1,2}")
PROMPT = (
    "Use the built-in image generation tool to edit the first image. "
    "The second image is a mask: black selects the clothing and white means preserve. "
    "Replace only the selected clothing with red and cream festive knitwear. "
    "Keep every face, the number of people, poses, hands, camera view and background. "
    "Return one edited PNG with the same crop and proportions. Do not add text or graphics."
)


class Problem(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


def atomic_json(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value), encoding="utf-8")
    os.replace(temp, path)


def memory_capacity():
    """Read memory for the entire service, including its Codex child processes."""
    try:
        entry = next(line[3:] for line in Path("/proc/self/cgroup").read_text().splitlines() if line.startswith("0::"))
        root = Path("/sys/fs/cgroup").resolve()
        group = (root / entry.lstrip("/")).resolve()
        if not group.is_relative_to(root):
            return {}
        limit = (group / "memory.max").read_text().strip()
        current = int((group / "memory.current").read_text())
        return {"memory_bytes": current, "memory_limit_bytes": int(limit) if limit.isdecimal() else None}
    except (OSError, StopIteration, ValueError):
        return {}


def png_size(data):
    if not (33 <= len(data) <= MAX_IMAGE and data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR"):
        return None
    width = int.from_bytes(data[16:20])
    height = int.from_bytes(data[20:24])
    return (width, height) if 32 <= width <= 2048 and 32 <= height <= 2048 else None


def quota_view(result):
    buckets = result.get("rateLimitsByLimitId") or {}
    if not isinstance(buckets, dict):
        buckets = {}
    if isinstance(result.get("rateLimits"), dict):
        fallback = result["rateLimits"]
        limit = fallback.get("limitId")
        buckets = {limit if isinstance(limit, str) else "codex": fallback, **buckets}
    windows = []
    for limit in ("codex", "image_gen", "imagegen_premium"):
        bucket = buckets.get(limit)
        if not isinstance(bucket, dict):
            continue
        for kind in ("primary", "secondary"):
            window = bucket.get(kind)
            if not isinstance(window, dict):
                continue
            used = window.get("usedPercent")
            if type(used) not in (int, float) or not 0 <= used <= 100:
                continue
            minutes, resets = window.get("windowDurationMins"), window.get("resetsAt")
            windows.append({"limit": limit, "window": kind, "usedPercent": used,
                            "minutes": minutes if type(minutes) is int and minutes > 0 else None,
                            "resetsAt": resets if type(resets) is int and 0 < resets < 10**11 else None})
    return {"checkedAt": int(time.time() * 1000), "windows": windows}


class AppServer:
    def __init__(self, executable, profile, cwd):
        self.proc = subprocess.Popen(
            [executable, "-c", 'cli_auth_credentials_store="file"', "-c", 'web_search="disabled"',
             "--enable", "image_generation", "--disable", "shell_tool", "--disable", "plugins",
             "--disable", "multi_agent", "--disable", "multi_agent_v2", "app-server"],
            cwd=cwd,
            env={"PATH": "/usr/bin:/bin", "HOME": str(profile), "CODEX_HOME": str(profile), "LANG": "C.UTF-8"},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )
        self.notifications = queue.Queue(maxsize=32)
        self.requests = {}
        self.threads = {}
        self.lock = threading.Lock()
        self.write_lock = threading.Lock()
        self.sequence = 0
        self.closed = threading.Event()
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            while not self.closed.is_set():
                line = self.proc.stdout.readline(MAX_EVENT + 1)
                if not line or len(line) > MAX_EVENT:
                    break
                item = json.loads(line)
                del line
                method = item.get("method")
                if method and "id" in item:
                    self.send({"id": item["id"], "error": {"code": -32601, "message": "Unsupported request"}})
                    continue
                params = item.get("params") or {}
                with self.lock:
                    if "id" in item:
                        inbox = self.requests.get(item["id"])
                    elif method == "account/login/completed":
                        inbox = self.notifications
                    elif (method in ("turn/completed", "thread/tokenUsage/updated") or
                          method == "item/completed" and params.get("item", {}).get("type") == "imageGeneration"):
                        inbox = self.threads.get(params.get("threadId"))
                    else:
                        inbox = None
                if inbox is not None:
                    if method == "item/completed":
                        # The PNG is already on disk. Keep its path only in the event queue.
                        params["item"] = {"type": "imageGeneration", "savedPath": params["item"].get("savedPath")}
                    inbox.put_nowait(item)
        except (OSError, ValueError, queue.Full):
            pass
        finally:
            self.closed.set()
            with self.lock:
                for inbox in (self.notifications, *self.requests.values(), *self.threads.values()):
                    try:
                        inbox.put_nowait(None)
                    except queue.Full:
                        pass

    def send(self, value):
        with self.write_lock:
            if self.closed.is_set():
                raise RuntimeError("codex_disconnected")
            self.proc.stdin.write(json.dumps(value).encode() + b"\n")
            self.proc.stdin.flush()

    @staticmethod
    def receive(inbox, deadline):
        item = inbox.get(timeout=max(0.01, deadline - time.monotonic()))
        if item is None:
            raise RuntimeError("codex_disconnected")
        return item

    def call(self, method, params, timeout=18):
        inbox = queue.Queue(maxsize=1)
        with self.lock:
            self.sequence += 1
            request_id = self.sequence
            self.requests[request_id] = inbox
        try:
            self.send({"id": request_id, "method": method, "params": params})
            item = self.receive(inbox, time.monotonic() + timeout)
            if "error" in item:
                raise RuntimeError("codex_request_rejected")
            return item["result"]
        finally:
            with self.lock:
                self.requests.pop(request_id, None)

    def watch(self, thread_id):
        with self.lock:
            self.threads[thread_id] = queue.Queue(maxsize=64)

    def event(self, deadline, thread_id=None):
        inbox = self.notifications if thread_id is None else self.threads[thread_id]
        return self.receive(inbox, deadline)

    def unwatch(self, thread_id):
        with self.lock:
            self.threads.pop(thread_id, None)

    def initialize(self):
        self.call("initialize", {"clientInfo": {"name": "mts_cards", "version": "1.0.0"},
                                 "capabilities": {"experimentalApi": True}})
        self.send({"method": "initialized"})

    def close(self):
        with self.write_lock:
            self.closed.set()
            if self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
                    self.proc.wait()


class Bridge:
    def __init__(self, state, executable, factory=AppServer, concurrency=1):
        self.state = state
        self.executable = executable
        self.factory = factory
        self.profiles = state / "profiles"
        self.jobs = state / "jobs"
        self.profiles.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.jobs.mkdir(mode=0o700, exist_ok=True)
        self.active_file = state / "active.json"
        self.active = None
        self.login = None
        self.login_running = set()
        self.running = {}
        self.concurrency = concurrency
        self.lock = threading.RLock()
        self.sessions = {}
        self.session_lock = threading.Lock()
        self.quota_cache = {}
        self.quota_reading = set()
        if self.active_file.exists():
            active = json.loads(self.active_file.read_text())
            if IDENTIFIER.fullmatch(active["profile"]) and (self.profiles / active["profile"]).is_dir():
                self.active = active
        for folder in self.jobs.iterdir():
            if not IDENTIFIER.fullmatch(folder.name):
                continue
            path = folder / "job.json"
            if not path.exists():
                shutil.rmtree(folder)
                continue
            job = json.loads(path.read_text())
            if job["state"] == "running":
                self.finish_job(folder, job, "failed", "provider_timeout", "uncertain")
        self.prune()
        for profile in self.profiles.iterdir():
            generated = profile / "generated_images"
            if IDENTIFIER.fullmatch(profile.name) and generated.is_dir() and generated.resolve() == generated:
                shutil.rmtree(generated)

    def session(self, profile):
        with self.session_lock:
            app = self.sessions.get(profile.name)
            if app and not app.closed.is_set():
                return app
            if app:
                app.close()
            app = self.factory(self.executable, profile, self.jobs)
            try:
                app.initialize()
            except BaseException:
                app.close()
                raise
            self.sessions[profile.name] = app
            return app

    def limits(self, profile):
        with self.lock:
            if not self.active or self.active["profile"] != profile:
                return None
            cached = self.quota_cache.get(profile)
            if cached and time.monotonic() < cached[0]:
                return cached[1]
            if profile in self.quota_reading:
                return cached[1] if cached else None
            self.quota_reading.add(profile)
        snapshot = None
        try:
            snapshot = quota_view(self.session(self.profiles / profile).call("account/rateLimits/read", {}, timeout=5))
        except (OSError, RuntimeError, TimeoutError, queue.Empty, ValueError, KeyError):
            pass
        finally:
            with self.lock:
                self.quota_cache[profile] = (time.monotonic() + QUOTA_TTL, snapshot)
                self.quota_reading.discard(profile)
        return snapshot

    def account(self, owner, include_quota=False):
        with self.lock:
            profile = self.active and self.active["profile"]
            current = self.active and {key: self.active[key] for key in ("email", "planType", "connectedAt")}
            pending = None
            if self.login:
                pending = {"state": self.login["state"]}
                if self.login["owner"] == owner:
                    pending.update({key: self.login[key] for key in ("code", "url", "expiresAt", "error")})
            result = {"active": current, "pending": pending, "concurrency": self.concurrency}
        if include_quota and profile:
            result["profile"] = profile
            result["quota"] = self.limits(profile)
        return result

    def capacity(self):
        with self.lock:
            slots = {"slots": self.concurrency, "profile": self.active["profile"]} if self.active else {"slots": 0}
            snapshots = {**slots, "running": len(self.running)}
        return {**snapshots, **memory_capacity()}

    def begin_login(self, owner):
        with self.lock:
            if self.login and self.login["state"] in ("starting", "waiting"):
                if self.login["owner"] != owner:
                    raise Problem(409, "login_in_progress")
                return self.account(owner)
            if self.login_running:
                raise Problem(409, "login_in_progress")
            profile = str(uuid.uuid4())
            directory = self.profiles / profile
            directory.mkdir(mode=0o700)
            attempt = {"owner": owner, "profile": profile, "state": "starting", "code": None,
                       "url": None, "expiresAt": int(time.time() * 1000) + 600000, "error": None,
                       "cancel": threading.Event()}
            self.login = attempt
            self.login_running.add(profile)
            threading.Thread(target=self.login_task, args=(attempt, directory), daemon=True).start()
            return self.account(owner)

    def cancel_login(self, owner):
        with self.lock:
            if self.login and self.login["owner"] != owner:
                raise Problem(409, "login_in_progress")
            if self.login:
                self.login["cancel"].set()
                self.login = None
            return self.account(owner)

    def login_task(self, attempt, directory):
        app = None
        try:
            app = self.factory(self.executable, directory, directory)
            app.initialize()
            info = app.call("account/login/start", {"type": "chatgptDeviceCode"})
            if (info.get("type") != "chatgptDeviceCode" or info.get("verificationUrl") != DEVICE_URL
                    or not CODE.fullmatch(info.get("userCode", ""))):
                raise RuntimeError("device_code_unavailable")
            with self.lock:
                if attempt["cancel"].is_set():
                    return
                attempt.update(state="waiting", code=info["userCode"], url=DEVICE_URL)
            deadline = time.monotonic() + 580
            while time.monotonic() < deadline and not attempt["cancel"].is_set():
                try:
                    event = app.event(min(deadline, time.monotonic() + 1))
                except queue.Empty:
                    continue
                params = event.get("params", {})
                if event.get("method") != "account/login/completed" or params.get("loginId") != info["loginId"]:
                    continue
                if not params.get("success"):
                    raise Problem(409, "login_failed")
                account = app.call("account/read", {"refreshToken": False}).get("account") or {}
                if account.get("type") != "chatgpt" or not account.get("email"):
                    raise Problem(409, "login_failed")
                activated = {"profile": attempt["profile"], "email": account["email"][:254],
                             "planType": str(account.get("planType") or "")[:40], "connectedAt": int(time.time() * 1000)}
                with self.lock:
                    if not attempt["cancel"].is_set() and self.login is attempt:
                        atomic_json(self.active_file, activated)
                        self.active = activated
                        self.login = None
                return
            raise Problem(409, "login_expired")
        except (OSError, RuntimeError, TimeoutError, queue.Empty, ValueError, KeyError, Problem) as error:
            with self.lock:
                if self.login is attempt:
                    attempt.update(state="failed", code=None, url=None,
                                   error=error.code if isinstance(error, Problem) else "login_failed")
        finally:
            if app:
                app.close()
            with self.lock:
                self.login_running.discard(attempt["profile"])
            self.prune()

    def submit(self, job_id, body):
        photo_end = int.from_bytes(body[:4]) + 4
        photo, mask = body[4:photo_end], body[photo_end:]
        if not (4 < photo_end < len(body) and png_size(photo) and png_size(photo) == png_size(mask)):
            raise Problem(422, "invalid_images")
        digest = hashlib.sha256(body).hexdigest()
        folder = self.jobs / job_id
        with self.lock:
            if (folder / "job.json").exists():
                job = json.loads((folder / "job.json").read_text())
                if job["digest"] != digest:
                    raise Problem(409, "job_conflict")
                return self.view(job)
            if not self.active:
                raise Problem(409, "account_required")
            if len(self.running) >= self.concurrency:
                raise Problem(429, "busy")
            folder.mkdir(mode=0o700, exist_ok=True)
            (folder / "photo.png").write_bytes(photo)
            (folder / "mask.png").write_bytes(mask)
            job = {"id": job_id, "digest": digest, "profile": self.active["profile"], "state": "running",
                   "created": time.time()}
            atomic_json(folder / "job.json", job)
            self.running[job_id] = job
            threading.Thread(target=self.render, args=(folder, job), daemon=True).start()
            return self.view(job)

    def render(self, folder, job):
        app, thread, turn = None, None, None
        submitted, terminal = False, False
        state, reason, charge = "failed", "provider_rejected", "none"
        profile = self.profiles / job["profile"]
        try:
            app = self.session(profile)
            thread = app.call("thread/start", {"cwd": str(folder), "approvalPolicy": "never",
                                               "sandbox": "read-only", "ephemeral": True})["thread"]["id"]
            if not isinstance(thread, str) or not THREAD_ID.fullmatch(thread):
                raise ValueError("invalid_thread")
            app.watch(thread)
            submitted = True
            turn = app.call("turn/start", {"threadId": thread, "input": [
                {"type": "text", "text": PROMPT, "text_elements": []},
                {"type": "localImage", "path": str(folder / "photo.png")},
                {"type": "localImage", "path": str(folder / "mask.png")},
            ]})["turn"]["id"]
            result = None
            completed = False
            deadline = time.monotonic() + 240
            while time.monotonic() < deadline:
                event = app.event(deadline, thread)
                params = event.get("params", {})
                item = params.get("item", {})
                method = event.get("method")
                if params.get("turnId") == turn:
                    if method == "thread/tokenUsage/updated":
                        tokens = params.get("tokenUsage", {}).get("total", {}).get("totalTokens")
                        if type(tokens) is int and 0 <= tokens <= 10**9:
                            job["tokens"] = max(job.get("tokens", 0), tokens)
                    if method == "item/completed" and item.get("type") == "imageGeneration" and item.get("savedPath"):
                        file = Path(item["savedPath"]).resolve()
                        if file.is_relative_to(profile / "generated_images" / thread) and file.stat().st_size <= MAX_IMAGE:
                            result = file.read_bytes()
                if method == "turn/completed" and params.get("turn", {}).get("id") == turn:
                    terminal = True
                    completed = params["turn"].get("status") == "completed"
                    break
            if completed and result and png_size(result):
                (folder / "result.png").write_bytes(result)
                state, reason, charge = "ready", None, "spent"
            else:
                reason, charge = "invalid_result", "uncertain"
        except (OSError, RuntimeError, TimeoutError, queue.Empty, ValueError, KeyError):
            if submitted:
                reason, charge = "provider_timeout", "uncertain"
        finally:
            if app and isinstance(thread, str) and THREAD_ID.fullmatch(thread):
                if submitted and not terminal:
                    self.interrupt(app, thread, turn)
                app.unwatch(thread)
                try:
                    app.call("thread/unsubscribe", {"threadId": thread}, timeout=2)
                except (OSError, RuntimeError, TimeoutError, queue.Empty):
                    pass
                generated = profile / "generated_images" / thread
                if generated.is_dir() and not generated.is_symlink() and generated.resolve() == generated:
                    shutil.rmtree(generated, ignore_errors=True)
            with self.lock:
                try:
                    self.finish_job(folder, job, state, reason, charge)
                finally:
                    self.running.pop(job["id"], None)
            self.prune()

    @staticmethod
    def interrupt(app, thread, turn):
        if turn:
            try:
                app.call("turn/interrupt", {"threadId": thread, "turnId": turn}, timeout=3)
                deadline = time.monotonic() + 3
                while time.monotonic() < deadline:
                    event = app.event(deadline, thread)
                    if event.get("method") == "turn/completed" and event.get("params", {}).get("turn", {}).get("id") == turn:
                        return
            except (OSError, RuntimeError, TimeoutError, queue.Empty):
                pass
        app.close()

    def finish_job(self, folder, job, state, reason, charge):
        (folder / "photo.png").unlink(missing_ok=True)
        (folder / "mask.png").unlink(missing_ok=True)
        job.update(state=state, reason=reason, charge=charge, finished=time.time())
        atomic_json(folder / "job.json", job)
        print(json.dumps({"event": "card_codex_job", **self.view(job)}), flush=True)

    @staticmethod
    def view(job):
        elapsed = round((job["finished"] - job["created"]) * 1000) if "finished" in job and "created" in job else None
        return {"id": job["id"], "state": job["state"], "reason": job.get("reason"), "charge": job.get("charge"),
                "profile": job["profile"], "tokens": job.get("tokens"), "elapsedMs": elapsed}

    def job(self, job_id, image=False):
        folder = self.jobs / job_id
        with self.lock:
            if not (folder / "job.json").is_file():
                raise Problem(404, "job_not_found")
            job = json.loads((folder / "job.json").read_text())
            if image:
                file = folder / "result.png"
                if job["state"] != "ready" or time.time() >= job["finished"] + RESULT_TTL or not file.is_file():
                    raise Problem(404, "image_not_found")
                return file.read_bytes()
            return self.view(job)

    def delete_image(self, job_id):
        folder = self.jobs / job_id
        with self.lock:
            path = folder / "job.json"
            if path.is_file() and json.loads(path.read_text())["state"] == "running":
                raise Problem(409, "job_running")
            removed = 0
            for name in ("photo.png", "mask.png", "result.png"):
                try:
                    (folder / name).unlink()
                except FileNotFoundError:
                    continue
                removed += 1
            if removed:
                print(json.dumps({"event": "card_codex_cleanup", "jobId": job_id,
                                  "reason": "deleted", "files": removed}), flush=True)
            return {"deleted": True}

    def prune(self):
        with self.lock:
            keep = self.login_running | self.quota_reading | {entry["profile"] for entry in self.running.values()}
            if self.active:
                keep.add(self.active["profile"])
            for entry in self.profiles.iterdir():
                if IDENTIFIER.fullmatch(entry.name) and entry.name not in keep and entry.is_dir() and not entry.is_symlink():
                    with self.session_lock:
                        app = self.sessions.pop(entry.name, None)
                        if app:
                            app.close()
                    self.quota_cache.pop(entry.name, None)
                    shutil.rmtree(entry)
            now = time.time()
            for entry in self.jobs.iterdir():
                if not IDENTIFIER.fullmatch(entry.name) or not (entry / "job.json").is_file():
                    continue
                record = json.loads((entry / "job.json").read_text())
                finished = record.get("finished")
                if finished and finished + RECORD_TTL <= now:
                    shutil.rmtree(entry)
                elif finished and finished + RESULT_TTL <= now:
                    result = entry / "result.png"
                    if result.is_file():
                        result.unlink(missing_ok=True)
                        print(json.dumps({"event": "card_codex_cleanup", "jobId": entry.name,
                                          "reason": "expired", "files": 1}), flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def dispatch(self, method):
        get, post = method == "GET", method == "POST"
        path = urlsplit(self.path).path
        if get and path == "/healthz":
            return 200, {"ok": True}
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode("latin-1"), self.server.authorization):
            raise Problem(401, "unauthorized")
        self.connection.settimeout(15)
        bridge = self.server.bridge
        if get and path == "/v1/capacity":
            return 200, bridge.capacity()
        owner = self.headers.get("X-MTS-Admin", "")
        if path.startswith("/v1/account") and OWNER.fullmatch(owner):
            if get and path == "/v1/account":
                return 200, bridge.account(owner, include_quota=True)
            if post and path == "/v1/account/login":
                return 202, bridge.begin_login(owner)
            if post and path == "/v1/account/cancel":
                return 200, bridge.cancel_login(owner)
        match = re.fullmatch(r"/v1/jobs/(" + IDENTIFIER.pattern + r")(/image)?", path)
        if match:
            job_id, image = match.groups()
            if get:
                return 200, bridge.job(job_id, image=bool(image))
            if method == "DELETE" and image:
                return 200, bridge.delete_image(job_id)
            if post and not image:
                size = self.headers.get("Content-Length", "")
                if not size.isdecimal() or not 70 <= int(size) <= MAX_IMAGE + 4:
                    raise Problem(413, "invalid_size")
                body = self.rfile.read(int(size))
                if len(body) != int(size):
                    raise Problem(400, "incomplete_upload")
                return 202, bridge.submit(job_id, body)
        raise Problem(404, "not_found")

    def handle_request(self, method):
        try:
            status, body = self.dispatch(method)
        except Problem as error:
            status, body = error.status, {"error": error.code}
        except (OSError, ValueError, RuntimeError):
            status, body = 503, {"error": "temporarily_unavailable"}
        mime = "image/png" if isinstance(body, bytes) else "application/json"
        payload = body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(payload)
        except OSError:
            pass

    def do_GET(self):
        self.handle_request("GET")

    def do_POST(self):
        self.handle_request("POST")

    def do_DELETE(self):
        self.handle_request("DELETE")


class Server(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, port, bridge, key):
        super().__init__(("127.0.0.1", port), Handler)
        self.bridge = bridge
        self.authorization = ("Bearer " + key).encode("ascii")
        self.next_cleanup = time.monotonic() + 60

    def service_actions(self):
        if time.monotonic() >= self.next_cleanup:
            self.next_cleanup = time.monotonic() + 60
            self.bridge.prune()


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18972)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--codex", required=True)
    parser.add_argument("--key-file", type=Path, required=True)
    parser.add_argument("--concurrency", type=int, default=os.environ.get("MTS_CARD_CODEX_CONCURRENCY", "1"))
    args = parser.parse_args()
    if not 1 <= args.concurrency <= MAX_CONCURRENCY:
        parser.error(f"--concurrency must be between 1 and {MAX_CONCURRENCY}")
    service_key = args.key_file.read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-f0-9]{64}", service_key):
        raise SystemExit("Invalid bridge credential")
    with Server(args.port, Bridge(args.state.resolve(), args.codex, concurrency=args.concurrency), service_key) as server:
        server.serve_forever()
