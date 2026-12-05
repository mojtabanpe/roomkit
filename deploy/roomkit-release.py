#!/usr/bin/env python3
"""Production release entrypoint. Install outside the synchronized stack."""
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

REGISTRY = "ghcr.io/mojtabanpe/roomkit"
ROLLBACK = "37d3f30952b05099bd4233fab2034bd0b3f90bc2"
INCOMPATIBLE_REVISION = "820f98f4305b780f2a9019224ec09085f5688250"
REVISION = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
MAX_BUNDLE_BYTES = 16 * 1024 * 1024
SERVICES = ("api", "mcp", "web")


class Rejected(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Rejected(message)


def request(argv, ssh_command):
    if ssh_command is not None:
        words = ssh_command.split()
        require(words[:1] == ["roomkit-release"], "Unsupported SSH command.")
        argv = words[1:]
    require(len(argv) in (2, 3), "Expected check, release, or rollback.")
    operation, revision = argv[-2:]
    require(
        (len(argv) == 2 or argv[0] == "check") and operation in ("release", "rollback"),
        "Expected [check] release or [check] rollback.",
    )
    require(bool(REVISION.fullmatch(revision)), "Expected a full commit SHA.")
    require(revision != INCOMPATIBLE_REVISION, "This revision cannot protect restricted messages.")
    if operation == "rollback":
        require(revision == ROLLBACK, "This revision is not the compatible rollback target.")
    return len(argv) == 3, operation, revision


def approved(policy, operation, revision):
    approvals = json.loads(policy.read_text())
    require(isinstance(approvals, dict), "Release policy must be a mapping.")
    entry = approvals.get(revision)
    require(isinstance(entry, dict), "Revision has no approved image set.")
    expected = (*SERVICES, "bundle") if operation == "release" else ("api", "mcp")
    require(
        all(isinstance(entry.get(key), str) and DIGEST.fullmatch(entry[key]) for key in expected),
        "The approved digest set is incomplete or invalid.",
    )
    return entry


def unpack_release(source, bundle, staging, expected_digest):
    checksum = hashlib.sha256()
    total = 0
    with bundle.open("xb") as file:
        while chunk := source.read(64 * 1024):
            total += len(chunk)
            require(total <= MAX_BUNDLE_BYTES, "Deployment bundle exceeds the size limit.")
            checksum.update(chunk)
            file.write(chunk)
    require("sha256:" + checksum.hexdigest() == expected_digest, "Deployment bundle digest differs.")
    staging.mkdir()
    with tarfile.open(bundle, "r:") as archive:
        for member in archive:
            parts = PurePosixPath(member.name).parts
            require(
                parts[:1] == ("deploy",) and ".." not in parts
                and all(part != ".env" and not part.startswith(".env.bak.") for part in parts),
                "Unexpected file in the approved deployment bundle.",
            )
            target = staging.joinpath(*parts[1:])
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                require(member.isfile(), "Only files and directories are deployable.")
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as original, target.open("xb") as destination:
                    shutil.copyfileobj(original, destination)
                target.chmod(0o755 if member.mode & 0o111 else 0o644)


def compose_environment(entry):
    names = {service: f"ROOMKIT_RELEASE_{service.upper()}_IMAGE" for service in SERVICES}
    pins = {service: f"{REGISTRY}-{service}@{entry[service]}" for service in SERVICES}
    env = {key: value for key, value in os.environ.items() if not key.startswith("COMPOSE_")}
    env.update({names[service]: image for service, image in pins.items()})
    return env, pins


def compose(root, config):
    return ["docker", "compose", "--project-name", "roomkit", "--env-file",
            str(root / ".env"), "-f", str(config)]


def confirm_compose(command, env, pins):
    result = subprocess.run(
        [*command, "config", "--format", "json"], env=env, check=True,
        stdout=subprocess.PIPE,
    )
    config = json.loads(result.stdout)
    require(
        all(config["services"].get(service, {}).get("image") == image for service, image in pins.items()),
        "Compose does not resolve to the approved image set.",
    )


def sync_stack(staging, root):
    subprocess.run(
        [
            "rsync", "-a", "--delete",
            "--exclude=.env", "--exclude=.env.bak.*",
            "--exclude=monitoring/file_sd/gam*.json",
            "--exclude=monitoring/grafana/dashboards/gam/*",
            str(staging) + "/", str(root) + "/",
        ],
        check=True,
    )


def write_state(state, name, content):
    with tempfile.NamedTemporaryFile(mode="w", dir=state, delete=False) as file:
        file.write(content + "\n")
        filename = file.name
    os.replace(filename, state / name)


def verify_stack():
    targets = (
        ("roomkit.ir", "/api/", "200"), ("roomkit.ir", "/", "200"),
        ("roomkit.ir", "/mcp/probe", "405"), ("roomkit.ir", "/mcp", "405"),
        ("dashboard.roomkit.ir", "/", "200"), ("tenant.roomkit.ir", "/", "200"),
    )
    for _ in range(20):
        results = [
            subprocess.run(
                ["curl", "-sk", "--max-time", "3", "-o", "/dev/null", "-w", "%{http_code}",
                 "-H", f"Host: {host}", "https://localhost" + route],
                stdout=subprocess.PIPE, text=True,
            ).stdout
            for host, route, _ in targets
        ]
        if results == [code for _, _, code in targets]:
            print("API, MCP and web are healthy.")
            return
        time.sleep(3)
    raise Rejected("Deployment health check failed.")


def maintenance(root, command, env):
    monitoring = root / "monitoring/compose.monitoring.yaml"
    if monitoring.is_file():
        subprocess.run(["docker", "compose", "-f", str(monitoring), "--env-file",
                        str(root / ".env"), "up", "-d"], env=env, check=True)
        subprocess.run(["curl", "-fsS", "-X", "POST", "http://127.0.0.1:9090/-/reload"])
    names = ("dashboard.roomkit.ir", "tenant.roomkit.ir", "turn.roomkit.ir", "grafana.roomkit.ir")
    if all(subprocess.run(["getent", "ahostsv4", name], stdout=subprocess.DEVNULL).returncode == 0
           for name in names):
        domains = ["roomkit.ir", "www.roomkit.ir", *names, "livekit.roomkit.ir"]
        subprocess.run([*command, "run", "--rm", "--entrypoint", "certbot", "certbot",
                        "certonly", "--webroot", "-w", "/var/www/certbot", "--cert-name",
                        "roomkit.ir", "--expand", "--keep-until-expiring", "--non-interactive",
                        "--agree-tos", *[part for name in domains for part in ("-d", name)]],
                       env=env, check=True)
        subprocess.run([*command, "exec", "-T", "web", "nginx", "-s", "reload"],
                       env=env, check=True)
    subprocess.run(["docker", "image", "prune", "-f"], env=env, check=True)


def load_pins(policy, operation, revision, state):
    rollback_entry = approved(policy, "rollback", ROLLBACK)
    rollback = {service: rollback_entry[service] for service in ("api", "mcp")}
    saved = state / "rollback-pair.json"
    if saved.exists():
        require(json.loads(saved.read_text()) == rollback, "The approved rollback pair differs from the installed pin.")
    if operation == "rollback":
        require(saved.is_file(), "No managed rollback pair is installed yet.")
        web = (state / "web-digest").read_text().strip()
        require(bool(DIGEST.fullmatch(web)), "There is no managed web image pin.")
        return {**rollback, "web": web}, rollback
    return approved(policy, operation, revision), rollback


def apply(argv, ssh_command, source, root, config, state):
    check, operation, revision = request(argv, ssh_command)
    policy = config / "approved.json"
    load_pins(policy, operation, revision, state)
    if check:
        print("Approved release request.")
        return

    with (state / "lock").open("r+") as lock, tempfile.TemporaryDirectory() as temp:
        fcntl.flock(lock, fcntl.LOCK_EX)
        entry, rollback = load_pins(policy, operation, revision, state)
        env, pins = compose_environment(entry)
        command = compose(root, root / "compose.prod.yaml")
        if operation == "release":
            staging = Path(temp) / "stack"
            unpack_release(source, Path(temp) / "bundle.tar", staging, entry["bundle"])
            confirm_compose(compose(root, staging / "compose.prod.yaml"), env, pins)
            # Make both fallback images available before migrations can run.
            for service, digest in rollback.items():
                subprocess.run(["docker", "pull", f"{REGISTRY}-{service}@{digest}"], env=env, check=True)
            if not (state / "rollback-pair.json").exists():
                write_state(state, "rollback-pair.json", json.dumps(rollback))
            sync_stack(staging, root)
            write_state(state, "web-digest", entry["web"])
            subprocess.run([*command, "pull", *SERVICES], env=env, check=True)
            subprocess.run([*command, "up", "-d", "--remove-orphans"], env=env, check=True)
            maintenance(root, command, env)
        else:
            confirm_compose(command, env, pins)
            subprocess.run([*command, "pull", "api", "mcp"], env=env, check=True)
            subprocess.run([*command, "up", "-d", "--no-deps", "api", "mcp"], env=env, check=True)
        verify_stack()


def verify_policy_ownership(directory):
    directory_stat = directory.lstat()
    policy_stat = (directory / "approved.json").lstat()
    require(
        stat.S_ISDIR(directory_stat.st_mode)
        and stat.S_ISREG(policy_stat.st_mode)
        and all(item.st_uid == 0 and not item.st_mode & 0o022
                for item in (directory_stat, policy_stat)),
        "The release policy must be root-owned and protected from deploy-user writes.",
    )


if __name__ == "__main__":
    try:
        # sshd forces this entrypoint for the CI key. Fixed paths deliberately
        # ignore caller-supplied environment, working directory and arguments.
        remote = os.environ.get("SSH_ORIGINAL_COMMAND")
        if "SSH_CONNECTION" in os.environ and remote is None:
            raise Rejected("An explicit release command is required.")
        request(sys.argv[1:], remote)
        config = Path("/etc/roomkit-release")
        verify_policy_ownership(config)
        apply(sys.argv[1:], remote, sys.stdin.buffer, Path("/opt/roomkit"),
              config, Path("/var/lib/roomkit-release"))
    except (OSError, ValueError, Rejected, subprocess.CalledProcessError) as error:
        print(f"RoomKit release stopped: {error}", file=sys.stderr)
        sys.exit(1)
