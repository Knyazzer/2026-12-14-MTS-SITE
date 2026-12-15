import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("mts_poll", Path(__file__).with_name("poll.py"))
poll = importlib.util.module_from_spec(spec)
spec.loader.exec_module(poll)

REV = "a" * 40


class ReleaseGate(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        for key in ("MARKER", "RUNTIME_MARKER"):
            marker = Path(temp.name) / key
            self.replace(poll, key, marker)
            marker.write_text("b" * 40)
        self.head = self.replace(poll.subprocess, "check_output", return_value=REV + "\trefs/heads/master")
        self.install = self.replace(poll.subprocess, "run")
        self.deployment = dict(id=1, head_sha=REV, head_branch="master", event="push",
                        head_repository={"full_name": poll.REPO}, status="completed", conclusion="success")
        self.approval = dict(state="approved", user={"id": poll.OWNER_ID},
                             environments=[{"name": "production"}])
        self.check = self.deployment.copy()
        self.api = self.replace(poll, "github", side_effect=self.reply)

    def replace(self, *args, **kwargs):
        change = patch.object(*args, **kwargs)
        self.addCleanup(change.stop)
        return change.start()

    def reply(self, route):
        if route == "runs/1/approvals":
            return [self.approval]
        self.assertIn("branch=master&head_sha=" + REV, route)
        return {"workflow_runs": [self.check if route.startswith("workflows/check.yml/") else self.deployment]}

    def test_explicit_target(self):
        poll.MARKER.write_text(REV)
        poll.main([])
        self.install.assert_not_called()
        poll.main(["--runtime"])
        self.install.assert_called_once_with(["/usr/local/sbin/mts-deploy-runtime", REV], check=True, timeout=960)

    def test_no_bootstrap(self):
        poll.RUNTIME_MARKER.unlink()
        with self.assertRaises(SystemExit):
            poll.main(["--runtime"])
        self.install.assert_not_called()

    def test_audit_cannot_install(self):
        poll.RUNTIME_MARKER.unlink()
        poll.main(["--runtime", "--verify-only"])
        self.assertTrue(self.api.called)
        self.install.assert_not_called()

    def test_reject_stale_or_untrusted_approval(self):
        for row, key, value in [
            (self.deployment, "head_sha", "c" * 40), (self.check, "head_branch", "dev"),
            (self.check, "conclusion", "failure"), (self.deployment, "head_repository", {"full_name": "other/repo"}),
            (self.approval, "state", "rejected"), (self.approval, "user", {"id": 0}),
            (self.approval, "environments", [{"name": "staging"}]),
        ]:
            with self.subTest(key=key), patch.dict(row, {key: value}):
                poll.main(["--runtime"])
                self.install.assert_not_called()

    def test_current_skips_and_legacy_uses_old_installer(self):
        poll.RUNTIME_MARKER.write_text(REV)
        poll.main(["--runtime"])
        self.api.assert_not_called()
        poll.main([])
        self.install.assert_called_once_with(["/usr/local/sbin/mts-deploy", REV], check=True, timeout=960)


if __name__ == "__main__":
    unittest.main()
