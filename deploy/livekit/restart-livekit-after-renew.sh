#!/usr/bin/env bash
# Run on the HOST (not in a container) after certbot renews roomkit.ir.
# LiveKit does not hot-reload its TURN/TLS certificate, so a renewal leaves
# port 5349 (and the turns:443 path) serving the old cert until restart.
#
# Safety: never restart while a class is live. If participants are connected,
# defer (exit 0) and let the next run (nightly cron) try again. Reconcile
# (usage stay cleanup) is not deployed yet, so a restart with live participants
# would also leave orphan usage rows - another reason to gate on zero participants.
#
# Install (manual, one-time, on the server - not done by deploy):
#   chmod +x /opt/roomkit/restart-livekit-after-renew.sh
#   (crontab) 0 3 * * * /opt/roomkit/restart-livekit-after-renew.sh
set -euo pipefail

LIVEKIT_CONTAINER="${LIVEKIT_CONTAINER:-roomkit-livekit-1}"
LIVEKIT_URL="${LIVEKIT_URL:-http://127.0.0.1:7880}"
# API key name (public half) - see livekit.yaml webhook/api_key.
LIVEKIT_API_KEY="${LIVEKIT_API_KEY:-roomkit}"
LIVEKIT_API_SECRET="${LIVEKIT_API_SECRET:?set LIVEKIT_API_SECRET}"

# Count active participants via LiveKit server API.
count=$(python3 - "$LIVEKIT_URL" "$LIVEKIT_API_KEY" "$LIVEKIT_API_SECRET" <<'PY'
import jwt, time, json, urllib.request, sys
url, key, secret = sys.argv[1], sys.argv[2], sys.argv[3]
tok = jwt.encode({"iss": key, "sub": "admin", "iat": int(time.time()),
                  "exp": int(time.time()) + 60, "video": {"roomList": True}},
                 secret, algorithm="HS256")
req = urllib.request.Request(url + "/twirp/livekit.RoomService/ListRooms",
                            data=b"{}", headers={"Authorization": "Bearer " + tok,
                                                "Content-Type": "application/json"})
try:
    r = urllib.request.urlopen(req, timeout=10)
    rooms = json.loads(r.read()).get("rooms", [])
    print(sum(int(x.get("num_participants", 0)) for x in rooms))
except Exception:
    # If LiveKit is unreachable, do not restart.
    print("-1")
PY
)

if [ "$count" = "-1" ]; then
  echo "LiveKit unreachable; skipping restart."
  exit 0
fi
if [ "$count" -gt 0 ]; then
  echo "Live participants ($count); deferring restart."
  exit 0
fi

docker restart "$LIVEKIT_CONTAINER"
echo "LiveKit restarted (0 participants)."
