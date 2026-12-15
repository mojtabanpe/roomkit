#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker compose up -d --wait
trap 'docker compose down' EXIT

sleep 1

a=$(curl -sf -H 'X-Test-Client: 1.2.3.4' http://127.0.0.1:18080/ip)
b=$(curl -sf -H 'X-Test-Client: 5.6.7.8' http://127.0.0.1:18080/ip)

if [[ "$a" != *"1.2.3.4"* ]]; then
  echo "expected backend to see 1.2.3.4, got: $a" >&2
  exit 1
fi
if [[ "$b" != *"5.6.7.8"* ]]; then
  echo "expected backend to see 5.6.7.8, got: $b" >&2
  exit 1
fi

echo "real-ip-chain-test: ok (client_a=$a client_b=$b)"