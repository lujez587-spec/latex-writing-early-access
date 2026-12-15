#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for f in lab ops/snapshot ops/disk ops/backup-age ops/*.sh tests/*.sh; do bash -n "$f"; done
./tests/host.sh
./tests/kuma.sh
./tests/backup.sh
node --test tests/queue.test.mjs
LAB_ROOT="$PWD" LAB_SOCKET=/nonexistent/lab.sock SESSION_SECRET=placeholder INVITE_TOKEN_SECRET=placeholder \
  docker compose --env-file /dev/null -f compose.yml --profile monitor config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
env = services["editor"]["environment"]
for name in ("SANDBOXED_COMPILES", "DOCKER_RUNNER", "OVERLEAF_SECURE_COOKIE"):
    assert env[name] == "true"
assert env["ALLOWED_IMAGES"] == env["TEX_LIVE_DOCKER_IMAGE"]
assert env["COMPILE_TIMEOUT"] == "60"
groups = json.loads(env["COMPILE_GROUP_DOCKER_CONFIGS"])
for key in ("standard", "wordcount", "synctex", "synctex-output"):
    assert groups[key] == {
        "HostConfig.NetworkMode": "none", "HostConfig.PidsLimit": 128,
        "HostConfig.NanoCpus": 1000000000, "HostConfig.Memory": 1073741824,
        "HostConfig.MemorySwap": 1073741824, "HostConfig.AutoRemove": True,
    }
for name,service in services.items():
    assert not service.get("privileged")
    for entry in service.get("ports", []):
        assert name in ("caddy", "kuma") and entry["host_ip"] == "127.0.0.1"
print("Compose guard checks passed")
'
if [[ "${1:-}" = --offline ]]; then exit 0; fi
docker run --rm --network none -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
