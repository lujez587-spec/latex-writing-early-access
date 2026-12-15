#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "$PWD/.tmp-edge.XXXXXX")
id=$(docker run --rm -d -p 127.0.0.1::443 -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0)
trap 'docker stop "$id" >/dev/null; rm -f "$tmp/root.crt"; rmdir "$tmp"' EXIT
port=$(docker port "$id" 443/tcp | awk -F: 'NR==1{print $NF}')
for i in {1..20}; do
  if docker cp "$id:/data/caddy/pki/authorities/local/root.crt" "$tmp/root.crt" 2>/dev/null; then break; fi
  sleep 1
done
docker exec "$id" wget -q -O /dev/null --no-check-certificate https://localhost/_edge
for path in _edge internal/test; do
  status=$(curl -4 -sS --noproxy '*' --cacert "$tmp/root.crt" -o /dev/null -w '%{http_code}' "https://localhost:$port/$path")
  echo "$path $status"
  if [[ $path == _edge ]]; then [[ $status == 200 ]]; else [[ $status == 404 ]]; fi
done
