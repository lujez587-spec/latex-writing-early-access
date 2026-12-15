#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source ops/kuma.sh
[[ $(backup_status 100000 10000 no) = 'up backup-current' ]]
[[ $(backup_status 100000 6400 no) = 'down backup-missing-or-stale' ]]
[[ $(backup_status 100000 0 no) = 'down backup-missing-or-stale' ]]
[[ $(backup_status 100000 100001 no) = 'down backup-missing-or-stale' ]]
[[ $(backup_status 100000 10000 yes) = 'down backup-failed' ]]
python3 - <<'PY'
import json
from pathlib import Path
monitors = json.loads(Path("ops/kuma-monitors.json").read_text())
assert [m["type"] for m in monitors] == ["keyword", "http", "push", "push"]
assert monitors[0]["keyword"] == "web is alive"
assert [m["url"] for m in monitors[:2]] == ["https://editor.test/status", "https://editor.test/_edge"]
for monitor in monitors[:2]:
    assert monitor["ignoreTls"] is False and monitor["accepted_statuscodes"] == ["200"]
for monitor in monitors[2:]:
    assert monitor["interval"] == 120 and "pushToken" not in monitor
print("Kuma template and backup age checks passed")
PY
