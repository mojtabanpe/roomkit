import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "roomkit_release", Path(__file__).resolve().parents[2] / "deploy/roomkit-release.py"
)
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)

UNKNOWN = "0" * 40
FORWARD = "1" * 40
BASE_PAIR = {"api": "sha256:" + "a" * 64, "mcp": "sha256:" + "b" * 64}
OLD_WEB = "sha256:" + "c" * 64
FORWARD_PINS = {
    "api": "sha256:" + "d" * 64,
    "mcp": "sha256:" + "e" * 64,
    "web": "sha256:" + "f" * 64,
}


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        self.root, self.policy, self.state = [base / name for name in ("stack", "policy", "state")]
        for directory in (self.root, self.policy, self.state):
            directory.mkdir()
        (self.root / ".env").write_text("API_IMAGE=legacy-api\nMCP_IMAGE=legacy-mcp\n")
        (self.root / "compose.prod.yaml").write_text("active stack")
        (self.state / "lock").touch()
        (self.state / "rollback-pair.json").write_text(json.dumps(BASE_PAIR))
        (self.state / "web-digest").write_text(OLD_WEB + "\n")
        self.bundle = io.BytesIO()
        with tarfile.open(fileobj=self.bundle, mode="w") as archive:
            payload = b"candidate stack"
            member = tarfile.TarInfo("deploy/compose.prod.yaml")
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))
        self.bundle = self.bundle.getvalue()
        full_release = {
            **FORWARD_PINS,
            "bundle": "sha256:" + hashlib.sha256(self.bundle).hexdigest(),
        }
        self.approvals = {
            release.ROLLBACK: BASE_PAIR,
            release.INCOMPATIBLE_REVISION: full_release,
            FORWARD: full_release,
        }
        self.write_approvals()
        self.calls = []
        self.bad_compose = False
        mock_run = patch.object(release.subprocess, "run", side_effect=self.run_command)
        self.addCleanup(mock_run.stop)
        mock_run.start()

    def write_approvals(self):
        (self.policy / "approved.json").write_text(json.dumps(self.approvals))

    def apply(self, command, source=None):
        release.apply([], command, io.BytesIO(source or b""), self.root, self.policy, self.state)

    def contents(self):
        return {file: file.read_bytes() for root in (self.root, self.state)
                for file in root.rglob("*") if file.is_file()}

    def run_command(self, cmd, **kwargs):
        self.calls.append((cmd, kwargs))
        if cmd[0] == "docker" and "config" in cmd:
            services = {
                name: {"image": kwargs["env"][f"ROOMKIT_RELEASE_{name.upper()}_IMAGE"]}
                for name in release.SERVICES
            }
            if self.bad_compose:
                services["mcp"]["image"] = "legacy-mcp:820f98f"
            return subprocess.CompletedProcess(cmd, 0, json.dumps({"services": services}).encode())
        if cmd[0] == "curl":
            code = "405" if "https://localhost/mcp" in cmd[-1] else "200"
            return subprocess.CompletedProcess(cmd, 0, code)
        if cmd[0] == "getent":
            return subprocess.CompletedProcess(cmd, 1)
        return subprocess.CompletedProcess(cmd, 0)

    def assert_rejected_without_changes(self, command, source=None):
        before = self.contents()
        self.calls.clear()
        with self.assertRaises((release.Rejected, OSError)):
            self.apply(command, source)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.contents(), before)

    def test_incompatible_and_unknown_input_are_rejected_without_commands(self):
        for op in ("release", "rollback", "check release", "check rollback"):
            for revision in (release.INCOMPATIBLE_REVISION, "820f98f", UNKNOWN):
                with self.subTest(op=op, revision=revision):
                    self.assert_rejected_without_changes(f"roomkit-release {op} {revision}")

    def test_previous_workflow_and_overrides_are_rejected(self):
        for command in (
            "rsync --server /opt/roomkit",
            "bash -euo pipefail -s",
            "docker compose up -d",
            f"roomkit-release rollback {release.ROLLBACK} {UNKNOWN}",
            f"roomkit-release rollback {release.ROLLBACK}; true",
            f"roomkit-release rollback {FORWARD}",
        ):
            self.assert_rejected_without_changes(command)

    def test_modified_or_incomplete_approved_pair_is_rejected(self):
        for pair in ({"api": BASE_PAIR["api"]}, {**BASE_PAIR, "mcp": FORWARD_PINS["mcp"]}):
            self.approvals[release.ROLLBACK] = pair
            self.write_approvals()
            self.assert_rejected_without_changes(f"roomkit-release rollback {release.ROLLBACK}")
            self.assert_rejected_without_changes(f"roomkit-release release {FORWARD}", self.bundle)

    def test_known_bundle_with_different_bytes_is_rejected_without_commands(self):
        self.assert_rejected_without_changes(f"roomkit-release release {FORWARD}", b"wrong bundle")

    def test_rollback_uses_both_pinned_images_and_does_not_change_stack_files(self):
        before = self.contents()
        self.apply(f"roomkit-release check rollback {release.ROLLBACK}")
        self.assertEqual(self.calls, [])
        self.apply(f"roomkit-release rollback {release.ROLLBACK}")
        docker = [call for call in self.calls if call[0][0] == "docker"]
        self.assertEqual(len(docker), 3)
        self.assertEqual(docker[0][0][-3:], ["config", "--format", "json"])
        self.assertEqual(docker[1][0][-3:], ["pull", "api", "mcp"])
        self.assertEqual(docker[2][0][-5:], ["up", "-d", "--no-deps", "api", "mcp"])
        for _, options in docker:
            env = options["env"]
            for name, digest in {**BASE_PAIR, "web": OLD_WEB}.items():
                self.assertEqual(env[f"ROOMKIT_RELEASE_{name.upper()}_IMAGE"],
                                 f"{release.REGISTRY}-{name}@{digest}")
        self.assertEqual(self.contents(), before)

    def test_unmanaged_compose_resolves_to_wrong_pair_and_cannot_mutate(self):
        before = self.contents()
        self.bad_compose = True
        with self.assertRaises(release.Rejected):
            self.apply(f"roomkit-release rollback {release.ROLLBACK}")
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][0][-3:], ["config", "--format", "json"])
        self.assertEqual(self.contents(), before)

    def test_release_prefetches_rollback_pair_before_any_deployment(self):
        (self.state / "rollback-pair.json").unlink()
        self.apply(f"roomkit-release release {FORWARD}", self.bundle)
        commands = [command for command, _ in self.calls]
        self.assertEqual(commands[0][-3:], ["config", "--format", "json"])
        self.assertEqual(commands[1], ["docker", "pull", f"{release.REGISTRY}-api@{BASE_PAIR['api']}"])
        self.assertEqual(commands[2], ["docker", "pull", f"{release.REGISTRY}-mcp@{BASE_PAIR['mcp']}"])
        self.assertEqual(commands[3][0], "rsync")
        self.assertEqual(commands[4][-4:], ["pull", "api", "mcp", "web"])
        self.assertEqual(commands[5][-3:], ["up", "-d", "--remove-orphans"])
        self.assertEqual(json.loads((self.state / "rollback-pair.json").read_text()), BASE_PAIR)
        self.assertEqual((self.state / "web-digest").read_text().strip(), FORWARD_PINS["web"])
        self.assertEqual((self.root / ".env").read_text(), "API_IMAGE=legacy-api\nMCP_IMAGE=legacy-mcp\n")


if __name__ == "__main__":
    unittest.main()
