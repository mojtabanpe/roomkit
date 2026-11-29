#!/bin/sh
# Lightweight snapshot of LiveKit Prometheus metrics to the system log.
# Intended to run from cron every minute on the host:
#   * * * * * /opt/roomkit/livekit/metrics-snapshot.sh
# No heavy dependencies; only curl. Prometheus stays on 127.0.0.1:60001.
set -eu
URL="http://127.0.0.1:60001/metrics"
OUT=$(curl -s --max-time 5 "$URL" 2>/dev/null || true)
[ -z "$OUT" ] && { logger -t roomkit-metrics "prometheus scrape failed"; exit 0; }
# Extract a few headline series; everything else stays in Prometheus.
rooms=$(printf '%s\n' "$OUT" | awk '/^livekit_room_total/{print $2}' | tail -1)
participants=$(printf '%s\n' "$OUT" | awk '/^livekit_participant_total/{print $2}' | tail -1)
tracks=$(printf '%s\n' "$OUT" | awk '/^livekit_track_total/{print $2}' | tail -1)
logger -t roomkit-metrics "rooms=${rooms:-?} participants=${participants:-?} tracks=${tracks:-?}"
