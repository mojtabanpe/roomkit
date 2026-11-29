# Per-container metrics (textfile collector)

cAdvisor v0.49.1 fails on this host: Docker 29 uses the containerd snapshotter
(`docker info` → `driver-type io.containerd.snapshotter.v1`), and cAdvisor logs
`failed to identify the read-write layer ID ... mount-id: no such file or directory`.

`docker_stats_textfile.py` reads cgroup v2 + `/proc/<pid>/net/dev` and writes
`/var/lib/node_exporter/textfile/docker.prom` atomically. node_exporter (compose)
mounts that directory and runs with `--collector.textfile.directory`.

## One-time host install (owner of host systemd)

```sh
sudo install -d -m 0755 /var/lib/node_exporter/textfile
sudo install -m 0644 /opt/roomkit/monitoring/docker-stats/roomkit-docker-stats.service /etc/systemd/system/
sudo install -m 0644 /opt/roomkit/monitoring/docker-stats/roomkit-docker-stats.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now roomkit-docker-stats.timer
# verify
systemctl list-timers roomkit-docker-stats.timer --no-pager
head /var/lib/node_exporter/textfile/docker.prom
```

Runs as root (needs `docker` CLI + cgroup/proc reads), ~0.2 s per run, no containers touched.
Uninstall: `sudo systemctl disable --now roomkit-docker-stats.timer && sudo rm /etc/systemd/system/roomkit-docker-stats.*`.
