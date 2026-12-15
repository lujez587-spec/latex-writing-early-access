#!/usr/bin/env bash
# Verify the pinned CLSI patch against source, without exposing Docker to the app.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "$PWD/.tmp-upstream.XXXXXX")
trap 'rm -f "$tmp"/{CommandRunner.js,DockerRunner.mjs,CompileManager.js}; rmdir "$tmp"' EXIT
base=https://raw.githubusercontent.com/ayaka-notes/ayakaleaf-pro/71ca3ee8850cded7ba3a50a89f33075bfedfa4b0/services/clsi/app/js
for name in CommandRunner.js DockerRunner.mjs CompileManager.js; do
  curl --max-time 30 -fsSL "$base/$name" -o "$tmp/$name"
done
(
  cd "$tmp"
  node ../image/patch.mjs
  for file in CommandRunner.js DockerRunner.mjs CompileManager.js; do node --check "$file"; done
  grep -Fq 'Local TeX disabled' CommandRunner.js
  test "$(grep -Fc 'return queue.run' CompileManager.js)" = 3
  grep -Fq 'if (queue.cancel(' CompileManager.js
  grep -Fq 'texlive-basic@sha256:' DockerRunner.mjs
  grep -Fq 'const fingerprint = globalThis.crypto.randomUUID()' DockerRunner.mjs
  echo "Pinned source guards passed."
)
