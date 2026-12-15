#!/usr/bin/env bash
# Two-hop nginx chain without Docker (same real_ip rules as roomkit.conf / nginx-back.conf).
set -euo pipefail
cd "$(dirname "$0")"
ROOT="${TMPDIR:-/tmp}/roomkit-real-ip-test-$$"
NGINX="${NGINX_BIN:-/tmp/nginx-root/usr/sbin/nginx}"
mkdir -p "$ROOT/logs" "$ROOT/run"

cleanup() {
  if [[ -n "${BACK_PID:-}" ]] && kill -0 "$BACK_PID" 2>/dev/null; then kill "$BACK_PID" || true; fi
  if [[ -n "${FRONT_PID:-}" ]] && kill -0 "$FRONT_PID" 2>/dev/null; then kill "$FRONT_PID" || true; fi
  rm -rf "$ROOT"
}
trap cleanup EXIT

cat >"$ROOT/back.conf" <<'EOF'
worker_processes 1;
error_log logs/error.log;
pid run/back.pid;
events { worker_connections 64; }
http {
  client_body_temp_path tmp/client_temp;
  proxy_temp_path tmp/proxy_temp;
  fastcgi_temp_path tmp/fastcgi_temp;
  uwsgi_temp_path tmp/uwsgi_temp;
  scgi_temp_path tmp/scgi_temp;
  include conf/mime.types;
  set_real_ip_from 127.0.0.0/8;
  set_real_ip_from 10.0.0.0/8;
  set_real_ip_from 172.16.0.0/12;
  set_real_ip_from 192.168.0.0/16;
  real_ip_header X-Real-IP;
  real_ip_recursive on;
  server {
    listen 127.0.0.1:18081;
    access_log logs/access.log;
    location /ip {
      default_type text/plain;
      return 200 $remote_addr;
    }
  }
}
EOF

cat >"$ROOT/front.conf" <<'EOF'
worker_processes 1;
error_log logs/error.log;
pid run/front.pid;
events { worker_connections 64; }
http {
  client_body_temp_path tmp/client_temp;
  proxy_temp_path tmp/proxy_temp;
  fastcgi_temp_path tmp/fastcgi_temp;
  uwsgi_temp_path tmp/uwsgi_temp;
  scgi_temp_path tmp/scgi_temp;
  map $http_x_test_client $edge_client_ip {
    default $remote_addr;
    ~.      $http_x_test_client;
  }
  server {
    listen 127.0.0.1:18080;
    access_log logs/access.log;
    location / {
      proxy_pass http://127.0.0.1:18081;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $edge_client_ip;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
  }
}
EOF

mkdir -p "$ROOT/conf" "$ROOT/tmp"
cp /tmp/nginx-root/etc/nginx/mime.types "$ROOT/conf/"

"$NGINX" -p "$ROOT" -c back.conf
BACK_PID=$(cat "$ROOT/run/back.pid")
"$NGINX" -p "$ROOT" -c front.conf
FRONT_PID=$(cat "$ROOT/run/front.pid")

sleep 0.3

a=$(curl -sf -H 'X-Test-Client: 1.2.3.4' http://127.0.0.1:18080/ip)
b=$(curl -sf -H 'X-Test-Client: 5.6.7.8' http://127.0.0.1:18080/ip)
# Client cannot pick X-Real-IP through the edge proxy (host nginx uses $remote_addr).
spoof=$(curl -sf -H 'X-Real-IP: 9.9.9.9' http://127.0.0.1:18080/ip)

if [[ "$a" != *"1.2.3.4"* ]]; then
  echo "expected backend to see 1.2.3.4 via front hop, got: $a" >&2
  exit 1
fi
if [[ "$b" != *"5.6.7.8"* ]]; then
  echo "expected backend to see 5.6.7.8, got: $b" >&2
  exit 1
fi
if [[ "$spoof" == *"9.9.9.9"* ]]; then
  echo "edge proxy must not forward client-supplied X-Real-IP, got: $spoof" >&2
  exit 1
fi

echo "real-ip-chain-test: ok (client_a=$a client_b=$b spoofed_header_via_edge=$spoof)"