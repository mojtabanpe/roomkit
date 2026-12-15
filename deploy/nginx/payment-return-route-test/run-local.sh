#!/usr/bin/env bash
# Serves /payment/return as 200 + noindex (same regex as deploy/nginx/roomkit.conf).
set -euo pipefail
cd "$(dirname "$0")"
ROOT="${TMPDIR:-/tmp}/roomkit-payment-return-$$"
NGINX="${NGINX_BIN:-/tmp/nginx-root/usr/sbin/nginx}"
mkdir -p "$ROOT/logs" "$ROOT/run" "$ROOT/www" "$ROOT/conf" "$ROOT/tmp"
cp /tmp/nginx-root/etc/nginx/mime.types "$ROOT/conf/" 2>/dev/null || true
echo '<html>csr</html>' >"$ROOT/www/index.csr.html"

cleanup() {
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then kill "$PID" || true; fi
  rm -rf "$ROOT"
}
trap cleanup EXIT

cat >"$ROOT/nginx.conf" <<'EOF'
worker_processes 1;
error_log logs/error.log;
pid run/nginx.pid;
events { worker_connections 64; }
http {
  client_body_temp_path tmp/client_temp;
  proxy_temp_path tmp/proxy_temp;
  fastcgi_temp_path tmp/fastcgi_temp;
  uwsgi_temp_path tmp/uwsgi_temp;
  scgi_temp_path tmp/scgi_temp;
  server {
    listen 127.0.0.1:18082;
    root www;
    access_log logs/access.log;
    location ~ ^/(admin|profile|login|register|agent-rooms)(/|$)|^/(room|t|checkout)/|^/payment/return/?$ {
      add_header X-Robots-Tag "noindex, nofollow" always;
      try_files $uri $uri/index.html @csr_noindex;
    }
    location @csr_noindex {
      add_header X-Robots-Tag "noindex, nofollow" always;
      rewrite ^ /index.csr.html break;
    }
    location / {
      return 404;
    }
  }
}
EOF

"$NGINX" -p "$ROOT" -c nginx.conf
PID=$(cat "$ROOT/run/nginx.pid")
sleep 0.2

code=$(curl -s -o /dev/null -w '%{http_code}' \
  'http://127.0.0.1:18082/payment/return?payment=paid&orderId=00000000-0000-4000-8000-000000000001')
robots=$(curl -sI \
  'http://127.0.0.1:18082/payment/return?payment=pending' | tr -d '\r' | grep -i '^x-robots-tag:' || true)

if [[ "$code" != "200" ]]; then
  echo "expected HTTP 200 for /payment/return with query, got $code" >&2
  exit 1
fi
if [[ "$robots" != *"noindex"* ]]; then
  echo "expected X-Robots-Tag noindex, got: $robots" >&2
  exit 1
fi

echo "payment-return-route-test: ok (http=$code robots=${robots#x-robots-tag: })"