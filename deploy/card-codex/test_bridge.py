from pathlib import Path
import queue
import struct
import tempfile
import time
import unittest
import uuid

from bridge import Bridge, DEVICE_URL, Problem


PNG = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 48, 48) + bytes(12)
PREPARED = len(PNG).to_bytes(4) + PNG + PNG
OWNER = "a" * 64


class FixtureCodex:
    def __init__(self, _executable, profile, cwd):
        self.profile, self.cwd = profile, cwd
        self.events = queue.Queue()
        self.email = None

    def initialize(self):
        pass

    def call(self, method, params):
        if method == "account/login/start":
            self.email = self.emails.get_nowait()
            self.signs.put((self.profile, self.events, self.email))
            return {"type": "chatgptDeviceCode", "verificationUrl": DEVICE_URL, "userCode": "QWER-1234", "loginId": "fixture"}
        if method == "account/read":
            return {"account": {"type": "chatgpt", "email": self.email, "planType": "plus"}}
        if method == "thread/start":
            assert params["sandbox"] == "read-only" and params["ephemeral"]
            return {"thread": {"id": "test_thread"}}
        if method == "turn/start":
            artifact = self.profile / "generated_images" / "test" / "example.png"
            artifact.parent.mkdir(parents=True, exist_ok=True)
            artifact.write_bytes(PNG)
            self.events.put({"method": "item/completed", "params": {"turnId": "fixture_turn",
                             "item": {"type": "imageGeneration", "savedPath": str(artifact)}}})
            self.generations.put((self.profile, self.events))
            return {"turn": {"id": "fixture_turn"}}
        raise AssertionError(method)

    def event(self, deadline):
        return self.events.get(timeout=max(0.01, deadline - time.monotonic()))

    def close(self):
        pass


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

        new, second = self.start_login("two@example.org")
        self.assertEqual(self.bridge.account(OWNER)["active"]["email"], "one@example.org")
        self.approve(second)
        self.until(lambda: self.bridge.account(OWNER)["active"]["email"], lambda email: email == "two@example.org")
        self.assertTrue(old.is_dir())
        self.complete_image(in_flight)
        self.until(lambda: self.bridge.job(job), lambda value: value["state"] == "ready")
        self.assertEqual(self.bridge.job(job, image=True), PNG)
        self.assertEqual(self.bridge.submit(job, PREPARED)["state"], "ready")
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
        with self.assertRaises(Problem) as failure:
            self.bridge.submit(str(uuid.uuid4()), PREPARED)
        self.assertEqual(failure.exception.code, "account_required")
        self.assertEqual(list(self.bridge.jobs.iterdir()), [])
