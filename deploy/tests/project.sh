#!/usr/bin/env bash
# Run only in the dedicated lab after ./lab up. This creates a synthetic user and paper.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
source ops/host.sh
lab_host
lab_env
lab_containers up
test -s state/lab-ca.crt
curl --noproxy '*' -4fsS --cacert state/lab-ca.crt https://localhost:8443/status | grep -q 'web is alive'
case "${1:-}" in
  --new-or-existing) restore=0 ;;
  --restored) restore=1 ;;
  *) echo 'Choose --new-or-existing or --restored in an isolated lab.' >&2; exit 2 ;;
esac
record=$(compose exec -T -e EXPECT_RESTORE="$restore" -u www-data -w /overleaf/services/web editor node --input-type=module <tests/project.mjs | grep '^LAB_PDF ')
read -r _ project user build <<< "$record"
[[ "$project" =~ ^[a-f0-9]{24}$ && "$user" =~ ^[a-f0-9]{24}$ && "$build" =~ ^[a-f0-9-]+$ ]]
result="state/editor/data/output/$project-$user/generated-files/$build/output.pdf"
test "$(head -c 5 "$result")" = '%PDF-'
echo "Project $project compiled to a verified PDF ($(wc -c < "$result") bytes)."
