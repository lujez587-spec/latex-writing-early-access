#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source ops/host.sh
timeout() { [[ "$4" = docker ]] || return 1; shift 3; "$@"; }
docker() {
  [[ $1 = ps ]] || return 2
  if [[ $2 = -a ]]; then
    [[ $3 = --format ]] || return 2
    printf '%s' "$all"
  else
    [[ $2 = --format ]] || return 2
    printf '%s' "$running"
  fi
  return "$result"
}
reject() { if lab_containers "$1" 2>/dev/null; then echo "Unexpected acceptance: $1" >&2; exit 1; fi; }
result=1 all='' running=''
for phase in fresh up offline; do reject "$phase"; done
result=0
lab_containers fresh
running="123|ayaka-lab|$PWD|mongo"
all="$running"$'\n'"456|ayaka-lab|$PWD|editor"
lab_containers up
lab_containers offline
reject fresh
running=$all
reject offline
for other in 'abc|||' "abc|other|$PWD|redis" "abc|ayaka-lab|/another|redis" "abc|ayaka-lab|$PWD|unrelated"; do
  all=$other running=$other
  reject up
  reject offline
done
echo 'Dedicated daemon guard checks passed'
