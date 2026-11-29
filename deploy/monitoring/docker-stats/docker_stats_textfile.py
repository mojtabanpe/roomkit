#!/usr/bin/env python3
"""Write per-container metrics for node_exporter's textfile collector.

cAdvisor cannot run on this host (Docker 29 with the containerd snapshotter:
"failed to identify the read-write layer ID ... mount-id"), so this script
reads exact counters straight from cgroup v2 and /proc/<pid>/net/dev.

Output (atomic temp file + rename) defaults to
/var/lib/node_exporter/textfile/docker.prom.

Metrics (label `name` = container name, `network_mode` on network metrics):
  docker_container_cpu_usage_seconds_total   counter
  docker_container_memory_usage_bytes        gauge  (memory.current)
  docker_container_memory_working_set_bytes  gauge  (current - inactive_file)
  docker_container_memory_limit_bytes        gauge  (0 = unlimited)
  docker_container_network_receive_bytes_total / _transmit_bytes_total counter
  docker_container_pids                      gauge
  docker_container_up                        gauge  (1 for each running container)
  docker_stats_last_run_timestamp_seconds, docker_stats_success
Host-network containers (e.g. LiveKit) get no network series: their traffic is
the host NIC, already covered by node_network_*.
"""
import json
import os
import subprocess
import sys
import tempfile
import time

OUT = os.environ.get("DOCKER_STATS_OUT", "/var/lib/node_exporter/textfile/docker.prom")
CGROUP_ROOT = os.environ.get("CGROUP_ROOT", "/sys/fs/cgroup")


HELP = {
    "docker_container_up": "1 for each running container",
    "docker_container_cpu_usage_seconds_total": "Container CPU time (cgroup cpu.stat usage_usec)",
    "docker_container_memory_usage_bytes": "Container memory.current",
    "docker_container_memory_working_set_bytes": "Container memory.current minus inactive_file",
    "docker_container_memory_limit_bytes": "Container memory.max (0 = unlimited)",
    "docker_container_pids": "Container pids.current",
    "docker_container_network_receive_bytes_total": "Bytes received on non-lo interfaces of the container netns",
    "docker_container_network_transmit_bytes_total": "Bytes sent on non-lo interfaces of the container netns",
}


def esc(v):
    return str(v).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return None


def cgroup_dir(cid):
    for p in (
        f"{CGROUP_ROOT}/system.slice/docker-{cid}.scope",
        f"{CGROUP_ROOT}/docker/{cid}",
    ):
        if os.path.isdir(p):
            return p
    return None


def parse_kv(text):
    out = {}
    for line in (text or "").splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1].isdigit():
            out[parts[0]] = int(parts[1])
    return out


def net_bytes(pid):
    text = read(f"/proc/{pid}/net/dev")
    if text is None:
        return None
    rx = tx = 0
    for line in text.splitlines()[2:]:
        if ":" not in line:
            continue
        iface, data = line.split(":", 1)
        if iface.strip() == "lo":
            continue
        f = data.split()
        rx += int(f[0])
        tx += int(f[8])
    return rx, tx


def containers():
    ids = subprocess.run(
        ["docker", "ps", "-q", "--no-trunc"], capture_output=True, text=True, check=True, timeout=20
    ).stdout.split()
    if not ids:
        return []
    raw = subprocess.run(
        ["docker", "inspect", *ids], capture_output=True, text=True, check=True, timeout=20
    ).stdout
    return json.loads(raw)


def collect(items):
    series = {
        "docker_container_up": ("gauge", []),
        "docker_container_cpu_usage_seconds_total": ("counter", []),
        "docker_container_memory_usage_bytes": ("gauge", []),
        "docker_container_memory_working_set_bytes": ("gauge", []),
        "docker_container_memory_limit_bytes": ("gauge", []),
        "docker_container_pids": ("gauge", []),
        "docker_container_network_receive_bytes_total": ("counter", []),
        "docker_container_network_transmit_bytes_total": ("counter", []),
    }
    for c in items:
        cid = c["Id"]
        name = c["Name"].lstrip("/")
        netmode = (c.get("HostConfig") or {}).get("NetworkMode", "")
        pid = (c.get("State") or {}).get("Pid", 0)
        lbl = f'name="{esc(name)}"'
        series["docker_container_up"][1].append((lbl, 1))
        cg = cgroup_dir(cid)
        if cg:
            cpu = parse_kv(read(f"{cg}/cpu.stat"))
            if "usage_usec" in cpu:
                series["docker_container_cpu_usage_seconds_total"][1].append((lbl, cpu["usage_usec"] / 1e6))
            cur = read(f"{cg}/memory.current")
            if cur and cur.strip().isdigit():
                cur = int(cur)
                series["docker_container_memory_usage_bytes"][1].append((lbl, cur))
                inactive = parse_kv(read(f"{cg}/memory.stat")).get("inactive_file", 0)
                series["docker_container_memory_working_set_bytes"][1].append((lbl, max(cur - inactive, 0)))
            mx = (read(f"{cg}/memory.max") or "").strip()
            series["docker_container_memory_limit_bytes"][1].append((lbl, int(mx) if mx.isdigit() else 0))
            pids = (read(f"{cg}/pids.current") or "").strip()
            if pids.isdigit():
                series["docker_container_pids"][1].append((lbl, int(pids)))
        if netmode != "host" and pid:
            nb = net_bytes(pid)
            if nb:
                nl = f'{lbl},network_mode="{esc(netmode)}"'
                series["docker_container_network_receive_bytes_total"][1].append((nl, nb[0]))
                series["docker_container_network_transmit_bytes_total"][1].append((nl, nb[1]))
    return series


def render(series, ok, now):
    lines = []
    for metric, (mtype, samples) in series.items():
        lines.append(f"# HELP {metric} {HELP.get(metric, metric)}")
        lines.append(f"# TYPE {metric} {mtype}")
        for lbl, val in samples:
            lines.append(f"{metric}{{{lbl}}} {val:g}" if isinstance(val, float) else f"{metric}{{{lbl}}} {val}")
    lines.append("# HELP docker_stats_success 1 if the last docker_stats_textfile run succeeded")
    lines.append("# TYPE docker_stats_success gauge")
    lines.append(f"docker_stats_success {1 if ok else 0}")
    lines.append("# HELP docker_stats_last_run_timestamp_seconds Unix time of the last docker_stats_textfile run")
    lines.append("# TYPE docker_stats_last_run_timestamp_seconds gauge")
    lines.append(f"docker_stats_last_run_timestamp_seconds {now:.0f}")
    return "\n".join(lines) + "\n"


def write_atomic(path, text):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".docker.prom.")
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def main():
    ok = True
    try:
        series = collect(containers())
    except Exception as e:  # keep last-run/success metrics flowing
        print(f"docker_stats_textfile: {e}", file=sys.stderr)
        ok, series = False, {}
    write_atomic(OUT, render(series, ok, time.time()))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
