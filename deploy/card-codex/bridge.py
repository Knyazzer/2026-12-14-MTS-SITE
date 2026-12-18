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
RESULT_TTL = 900
RECORD_TTL = 3600
DEVICE_URL = "https://auth.openai.com/codex/device"
IDENTIFIER = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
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


def png_size(data):
    if not (33 <= len(data) <= MAX_IMAGE and data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR"):
        return None
    width = int.from_bytes(data[16:20])
    height = int.from_bytes(data[20:24])
    return (width, height) if 32 <= width <= 2048 and 32 <= height <= 2048 else None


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
        self.messages = queue.Queue(maxsize=32)
        self.notices = []
        self.sequence = 0
        self.closed = False
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            while not self.closed:
                line = self.proc.stdout.readline(MAX_EVENT + 1)
                if not line or len(line) > MAX_EVENT:
                    break
                self.messages.put(json.loads(line), timeout=5)
        except (OSError, ValueError, queue.Full):
            pass
        finally:
            try:
                self.messages.put(None, timeout=1)
            except queue.Full:
                pass

    def send(self, value):
        self.proc.stdin.write(json.dumps(value).encode() + b"\n")
        self.proc.stdin.flush()

    def receive(self, deadline):
        while True:
            item = self.messages.get(timeout=max(0.01, deadline - time.monotonic()))
            if item is None:
                raise RuntimeError("codex_disconnected")
            if "id" in item and "method" in item:
                self.send({"id": item["id"], "error": {"code": -32601, "message": "Unsupported request"}})
                continue
            return item

    def call(self, method, params, timeout=18):
        self.sequence += 1
        self.send({"id": self.sequence, "method": method, "params": params})
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            item = self.receive(deadline)
            if item.get("id") == self.sequence:
                if "error" in item:
                    raise RuntimeError("codex_request_rejected")
                return item["result"]
            if item.get("method"):
                self.notices.append(item)
                if len(self.notices) > 256:
                    raise RuntimeError("codex_notification_limit")
        raise TimeoutError("codex_request_timeout")

    def event(self, deadline):
        return self.notices.pop(0) if self.notices else self.receive(deadline)

    def initialize(self):
        self.call("initialize", {"clientInfo": {"name": "mts_cards", "version": "1.0.0"},
                                 "capabilities": {"experimentalApi": True}})
        self.send({"method": "initialized"})

    def close(self):
        self.closed = True
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()


class Bridge:
    def __init__(self, state, executable, factory=AppServer):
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
        self.running = None
        self.lock = threading.RLock()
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

    def account(self, owner):
        with self.lock:
            current = None
            if self.active:
                current = {key: self.active[key] for key in ("email", "planType", "connectedAt")}
            pending = None
            if self.login:
                pending = {"state": self.login["state"]}
                if self.login["owner"] == owner:
                    pending.update({key: self.login[key] for key in ("code", "url", "expiresAt", "error")})
            return {"active": current, "pending": pending}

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
            if self.running:
                raise Problem(429, "busy")
            folder.mkdir(mode=0o700, exist_ok=True)
            (folder / "photo.png").write_bytes(photo)
            (folder / "mask.png").write_bytes(mask)
            job = {"id": job_id, "digest": digest, "profile": self.active["profile"], "state": "running",
                   "created": time.time()}
            atomic_json(folder / "job.json", job)
            self.running = job
            threading.Thread(target=self.render, args=(folder, job), daemon=True).start()
            return self.view(job)

    def render(self, folder, job):
        app = None
        submitted = False
        state, reason, charge = "failed", "provider_rejected", "none"
        profile = self.profiles / job["profile"]
        try:
            app = self.factory(self.executable, profile, folder)
            app.initialize()
            thread = app.call("thread/start", {"cwd": str(folder), "approvalPolicy": "never",
                                               "sandbox": "read-only", "ephemeral": True})["thread"]["id"]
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
                event = app.event(deadline)
                params = event.get("params", {})
                item = params.get("item", {})
                if (event.get("method") == "item/completed" and params.get("turnId") == turn
                        and item.get("type") == "imageGeneration" and item.get("savedPath")):
                    file = Path(item["savedPath"]).resolve()
                    if file.is_relative_to(profile / "generated_images") and file.stat().st_size <= MAX_IMAGE:
                        result = file.read_bytes()
                if event.get("method") == "turn/completed" and params.get("turn", {}).get("id") == turn:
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
            if app:
                app.close()
            with self.lock:
                self.finish_job(folder, job, state, reason, charge)
                self.running = None
                generated = profile / "generated_images"
                if generated.is_dir() and not generated.is_symlink():
                    shutil.rmtree(generated, ignore_errors=True)
            self.prune()

    def finish_job(self, folder, job, state, reason, charge):
        (folder / "photo.png").unlink(missing_ok=True)
        (folder / "mask.png").unlink(missing_ok=True)
        job.update(state=state, reason=reason, charge=charge, finished=time.time())
        atomic_json(folder / "job.json", job)
        print(json.dumps({"event": "card_codex_job", **self.view(job)}), flush=True)

    @staticmethod
    def view(job):
        return {"id": job["id"], "state": job["state"], "reason": job.get("reason"), "charge": job.get("charge")}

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

    def prune(self):
        with self.lock:
            keep = self.login_running | {entry["profile"] for entry in (self.active, self.running) if entry}
            for entry in self.profiles.iterdir():
                if IDENTIFIER.fullmatch(entry.name) and entry.name not in keep and entry.is_dir() and not entry.is_symlink():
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
                    (entry / "result.png").unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def dispatch(self, post):
        path = urlsplit(self.path).path
        if not post and path == "/healthz":
            return 200, {"ok": True}
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode("latin-1"), self.server.authorization):
            raise Problem(401, "unauthorized")
        self.connection.settimeout(15)
        bridge = self.server.bridge
        owner = self.headers.get("X-MTS-Admin", "")
        if path.startswith("/v1/account") and OWNER.fullmatch(owner):
            if not post and path == "/v1/account":
                return 200, bridge.account(owner)
            if post and path == "/v1/account/login":
                return 202, bridge.begin_login(owner)
            if post and path == "/v1/account/cancel":
                return 200, bridge.cancel_login(owner)
        match = re.fullmatch(r"/v1/jobs/(" + IDENTIFIER.pattern + r")(/image)?", path)
        if match:
            job_id, image = match.groups()
            if not post:
                return 200, bridge.job(job_id, image=bool(image))
            if not image:
                size = self.headers.get("Content-Length", "")
                if not size.isdecimal() or not 70 <= int(size) <= MAX_IMAGE + 4:
                    raise Problem(413, "invalid_size")
                body = self.rfile.read(int(size))
                if len(body) != int(size):
                    raise Problem(400, "incomplete_upload")
                return 202, bridge.submit(job_id, body)
        raise Problem(404, "not_found")

    def handle_request(self, post):
        try:
            status, body = self.dispatch(post)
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
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)


class Server(ThreadingHTTPServer):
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
    args = parser.parse_args()
    service_key = args.key_file.read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-f0-9]{64}", service_key):
        raise SystemExit("Invalid bridge credential")
    with Server(args.port, Bridge(args.state.resolve(), args.codex), service_key) as server:
        server.serve_forever()
