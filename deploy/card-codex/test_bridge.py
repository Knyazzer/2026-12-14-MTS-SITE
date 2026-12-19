from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import queue
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import uuid

from bridge import AppServer, Bridge, DEVICE_URL, Problem


PNG = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 48, 48) + bytes(12)
PREPARED = len(PNG).to_bytes(4) + PNG + PNG
OWNER = "a" * 64


class AppServerTests(unittest.TestCase):
    def test_interleaved_replies_and_events_go_to_their_own_jobs(self):
        executable = r"""
import json, sys
starts = []
def send(value):
    print(json.dumps(value), flush=True)
for line in sys.stdin:
    request = json.loads(line)
    if "id" not in request:
        continue
    rpc, params, method = request["id"], request["params"], request["method"]
    if method == "thread/start":
        starts.append((rpc, params["model"]))
        if len(starts) == 30:
            for pending, thread in reversed(starts):
                send({"id": pending, "result": {"thread": {"id": thread}}})
    elif method == "turn/start":
        thread = params["threadId"]
        send({"method": "thread/tokenUsage/updated", "params": {"threadId": thread, "turnId": "turn-" + thread}})
        send({"id": rpc, "result": {"turn": {"id": "turn-" + thread}}})
        send({"method": "turn/completed", "params": {"threadId": thread, "turn": {"id": "turn-" + thread}}})
    else:
        send({"id": rpc, "result": {}})
"""
        spawn = subprocess.Popen
        with tempfile.TemporaryDirectory() as directory:
            profile = Path(directory)
            def fixture(_args, **kwargs):
                return spawn([sys.executable, "-u", "-c", executable], **{**kwargs, "env": os.environ})
            with patch("bridge.subprocess.Popen", side_effect=fixture):
                app = AppServer("fixture", profile, profile)
            try:
                app.initialize()
                def process(n):
                    thread = f"thread-{n}"
                    self.assertEqual(app.call("thread/start", {"model": thread}, timeout=5)["thread"]["id"], thread)
                    app.watch(thread)
                    turn = app.call("turn/start", {"threadId": thread}, timeout=5)["turn"]["id"]
                    self.assertEqual(app.event(time.monotonic() + 5, thread)["params"]["turnId"], turn)
                    self.assertEqual(app.event(time.monotonic() + 5, thread)["params"]["turn"]["id"], turn)
                    app.unwatch(thread)
                with ThreadPoolExecutor(max_workers=30) as workers:
                    list(workers.map(process, range(30)))
            finally:
                app.close()


class FixtureCodex:
    def __init__(self, _executable, profile, cwd):
        self.profile, self.cwd = profile, cwd
        self.events = queue.Queue()
        self.threads = {}
        self.closed = threading.Event()
        self.email = None

    def initialize(self):
        pass

    def call(self, method, params, timeout=18):
        if method == "account/login/start":
            self.email = self.emails.get_nowait()
            self.signs.put((self.profile, self.events, self.email))
            return {"type": "chatgptDeviceCode", "verificationUrl": DEVICE_URL, "userCode": "QWER-1234", "loginId": "fixture"}
        if method == "account/read":
            return {"account": {"type": "chatgpt", "email": self.email, "planType": "plus"}}
        if method == "account/rateLimits/read":
            return {"rateLimitsByLimitId": {"codex": {"primary": {"usedPercent": 33}},
                                            "image_gen": {"primary": {"usedPercent": 12}}}}
        if method == "thread/start":
            assert params["sandbox"] == "read-only" and params["ephemeral"]
            return {"thread": {"id": str(uuid.uuid4())}}
        if method == "turn/start":
            thread_id = params["threadId"]
            events = self.threads[thread_id]
            artifact = self.profile / "generated_images" / thread_id / "example.png"
            artifact.parent.mkdir(parents=True, exist_ok=True)
            source = Path(params["input"][1]["path"]).read_bytes()
            artifact.write_bytes(source)
            events.put({"method": "item/completed", "params": {"threadId": thread_id, "turnId": "fixture_turn",
                        "item": {"type": "imageGeneration", "savedPath": str(artifact)}}})
            events.put({"method": "thread/tokenUsage/updated", "params": {"threadId": thread_id, "turnId": "other_turn",
                        "tokenUsage": {"total": {"totalTokens": 999999}}}})
            for tokens in (10, 52, 52):
                events.put({"method": "thread/tokenUsage/updated", "params": {"threadId": thread_id, "turnId": "fixture_turn",
                            "tokenUsage": {"total": {"totalTokens": tokens}}}})
            self.generations.put((self.profile, events))
            return {"turn": {"id": "fixture_turn"}}
        if method == "thread/unsubscribe":
            return {"status": "unsubscribed"}
        raise AssertionError(method)

    def watch(self, thread_id):
        self.threads[thread_id] = queue.Queue()

    def unwatch(self, thread_id):
        self.threads.pop(thread_id, None)

    def event(self, deadline, thread_id=None):
        inbox = self.events if thread_id is None else self.threads[thread_id]
        return inbox.get(timeout=max(0.01, deadline - time.monotonic()))

    def close(self):
        self.closed.set()


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        FixtureCodex.emails, FixtureCodex.signs, FixtureCodex.generations = queue.Queue(), queue.Queue(), queue.Queue()
        self.bridge = Bridge(Path(self.directory.name), "unused", FixtureCodex)

    def until(self, read, condition):
        for _ in range(120):
            value = read()
            if condition(value):
                return value
            time.sleep(0.01)
        self.fail("Timed out waiting for expected bridge state")

    def start_login(self, email):
        FixtureCodex.emails.put(email)
        self.bridge.begin_login(OWNER)
        profile, events, _ = FixtureCodex.signs.get(timeout=2)
        view = self.until(lambda: self.bridge.account(OWNER), lambda value: value["pending"]["state"] == "waiting")
        self.assertEqual(view["pending"]["code"], "QWER-1234")
        self.assertNotIn("code", self.bridge.account("b" * 64)["pending"])
        return profile, events

    def approve(self, events):
        events.put({"method": "account/login/completed", "params": {"loginId": "fixture", "success": True}})

    def complete_image(self, events):
        events.put({"method": "turn/completed", "params": {"turn": {"id": "fixture_turn", "status": "completed"}}})

    def test_device_login_switch_preserves_running_job_and_replays_its_receipt(self):
        old, first = self.start_login("one@example.org")
        self.approve(first)
        self.until(lambda: self.bridge.account(OWNER)["active"], bool)
        job = str(uuid.uuid4())
        self.assertEqual(self.bridge.submit(job, PREPARED)["state"], "running")
        self.assertEqual(self.bridge.submit(job, PREPARED)["state"], "running")
        profile, in_flight = FixtureCodex.generations.get(timeout=2)
        self.assertEqual(profile, old)
        with self.assertRaises(Problem) as failure:
            self.bridge.submit(str(uuid.uuid4()), PREPARED)
        self.assertEqual(failure.exception.status, 429)
        with self.assertRaises(Problem) as deletion:
            self.bridge.delete_image(job)
        self.assertEqual(deletion.exception.status, 409)

        new, second = self.start_login("two@example.org")
        self.assertEqual(self.bridge.account(OWNER)["active"]["email"], "one@example.org")
        self.approve(second)
        self.until(lambda: self.bridge.account(OWNER)["active"]["email"], lambda email: email == "two@example.org")
        self.assertTrue(old.is_dir())
        self.complete_image(in_flight)
        self.until(lambda: self.bridge.job(job), lambda value: value["state"] == "ready")
        self.assertEqual(self.bridge.job(job, image=True), PNG)
        self.assertEqual(self.bridge.submit(job, PREPARED)["state"], "ready")
        self.assertEqual(self.bridge.job(job)["tokens"], 52)
        self.assertEqual(self.bridge.delete_image(job), {"deleted": True})
        self.assertEqual(self.bridge.delete_image(job), {"deleted": True})
        with self.assertRaises(Problem) as missing:
            self.bridge.job(job, image=True)
        self.assertEqual(missing.exception.status, 404)
        self.assertEqual(self.bridge.job(job)["tokens"], 52)
        self.until(old.exists, lambda exists: not exists)
        self.assertFalse((self.bridge.jobs / job / "photo.png").exists())

        restarted = Bridge(Path(self.directory.name), "unused", FixtureCodex)
        self.assertEqual(restarted.account(OWNER)["active"]["email"], "two@example.org")
        next_job = str(uuid.uuid4())
        restarted.submit(next_job, PREPARED)
        next_profile, next_events = FixtureCodex.generations.get(timeout=2)
        self.assertEqual(next_profile, new)
        self.complete_image(next_events)
        self.until(lambda: restarted.job(next_job), lambda value: value["state"] == "ready")

    def test_cancelled_device_code_cannot_replace_the_active_account(self):
        old, first = self.start_login("one@example.org")
        self.approve(first)
        self.until(lambda: self.bridge.account(OWNER)["active"], bool)
        pending, events = self.start_login("two@example.org")
        self.bridge.cancel_login(OWNER)
        self.approve(events)
        self.until(pending.exists, lambda exists: not exists)
        self.assertTrue(old.is_dir())
        self.assertEqual(self.bridge.account(OWNER)["active"]["email"], "one@example.org")

    def test_missing_account_rejects_before_persisting_photo(self):
        capacity = self.bridge.capacity()
        self.assertEqual((capacity["slots"], capacity["running"]), (0, 0))
        self.assertNotIn("profile", capacity)
        with self.assertRaises(Problem) as failure:
            self.bridge.submit(str(uuid.uuid4()), PREPARED)
        self.assertEqual(failure.exception.code, "account_required")
        self.assertEqual(list(self.bridge.jobs.iterdir()), [])

    def test_thirty_jobs_share_one_session_without_crossing_images_or_usage(self):
        self.bridge.concurrency = 30
        profile, login = self.start_login("cards@example.org")
        self.approve(login)
        self.until(lambda: self.bridge.account(OWNER)["active"], bool)
        capacity = self.bridge.capacity()
        self.assertEqual((capacity["slots"], capacity["running"], capacity["profile"]), (30, 0, profile.name))
        quota = self.bridge.account(OWNER, include_quota=True)["quota"]
        self.assertEqual([(row["limit"], row["usedPercent"]) for row in quota["windows"]],
                         [("codex", 33), ("image_gen", 12)])

        for batch in (30, 30, 30, 10):
            submitted = {}
            for i in range(batch):
                job = str(uuid.uuid4())
                photo = PNG + bytes((i,))
                self.bridge.submit(job, len(photo).to_bytes(4) + photo + PNG)
                submitted[job] = photo
            active = [FixtureCodex.generations.get(timeout=3) for _ in range(batch)]
            self.assertEqual(len(self.bridge.running), batch)
            self.assertEqual(self.bridge.capacity()["running"], batch)
            self.assertEqual(len(self.bridge.sessions), 1)
            if batch == 30:
                with self.assertRaises(Problem) as failure:
                    self.bridge.submit(str(uuid.uuid4()), PREPARED)
                self.assertEqual(failure.exception.status, 429)
            for _, events in reversed(active):
                self.complete_image(events)
            for job, photo in submitted.items():
                ready = self.until(lambda: self.bridge.job(job), lambda value: value["state"] == "ready")
                self.assertEqual((ready["profile"], ready["tokens"]), (profile.name, 52))
                self.assertGreaterEqual(ready["elapsedMs"], 0)
                self.assertEqual(self.bridge.job(job, image=True), photo)
