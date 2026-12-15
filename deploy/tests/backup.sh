#!/usr/bin/env bash
# No Docker, cloud access, or credentials. Test the actual cold-backup and EXIT logic.
set -euo pipefail
cd "$(dirname "$0")/.."
source ops/backup.sh
if [[ "${1:-}" = worker ]]; then
  cd "$2"
  scenario=$3
  operation=backup stopped=no
  mkdir -p state/editor/data state/configdb state/mongo state/redis/appendonlydir
  touch state/mongo/WiredTiger
  tmpdir=$(mktemp -d "$PWD/.tmp-backup.XXXXXXXX")
  trap finish_snapshot EXIT
  timeout() {
    [[ $4 = gzip ]] || exit 2
    shift 3
    "$@"
  }
  service_state() {
    if [[ "$2" = *Health* ]]; then echo healthy
    elif [[ "$1" = editor ]]; then
      case "$scenario" in
        success|flush-fail) echo exited:2:false: ;;
        oom) echo exited:137:true: ;;
        *) echo exited:0:false: ;;
      esac
    else echo exited:0; fi
  }
  lab_containers() { [[ "$1" = offline && "$scenario" != sibling ]]; }
  limited_compose() {
    echo "$*" >>actions
    if [[ "$2" = logs ]]; then
      echo 'pre_shutdown.d/00_close_site pre_shutdown.d/01_flush_document_updater pre_shutdown.d/02_flush_project_history post_shutdown.d/10_syslog-ng.shutdown Init system aborted.'
      if [[ "$scenario" = flush-fail ]]; then echo 'flush_all.js failed with exit code 1'; fi
      return 0
    fi
    if [[ $2 = exec && "$*" = *--archive* ]]; then
      [[ "$scenario" != dump-fail ]] || return 9
      printf 'synthetic' | gzip
    fi
    if [[ $2 = up && "$*" = *editor && "$scenario" = restart-fail ]]; then return 10; fi
    return 0
  }
  restic() {
    echo "restic $*" >>actions
    case "$1" in
      snapshots) [[ "$scenario" != preflight-fail ]] ;;
      backup)
        [[ "$*" = *'/dump/sharelatex.archive.gz'* ]]
        [[ "${mounts[*]}" = *'/dump/sharelatex.archive.gz:ro'* ]]
        [[ "$(gzip -dc "$tmpdir/sharelatex.archive.gz")" = synthetic ]]
        if [[ "$scenario" = timeout ]]; then return 124; fi
        ;;
      check) [[ "$scenario" != check-fail ]] ;;
    esac
  }
  cold_backup
  exit 0
fi
root=$(mktemp -d "$PWD/.tmp-test-backup.XXXXXXXX")
trap 'rm -rf -- "$root"' EXIT
sample_env() {
  printf '%s\n' 'RESTIC_REPOSITORY=s3:https://storage.test/example' 'RESTIC_PASSWORD=sample' 'AWS_ACCESS_KEY_ID=sample' 'AWS_SECRET_ACCESS_KEY=sample='
}
sample_env | check_repository_env -
if { sample_env; echo 'RESTIC_REPOSITORY=s3:http://storage.test/example'; } | check_repository_env -; then exit 1; fi
if sample_env | sed 's/https:/http:/' | check_repository_env -; then exit 1; fi
if sample_env | sed 's/RESTIC_PASSWORD=sample/RESTIC_PASSWORD=/' | check_repository_env -; then exit 1; fi
echo "Backup repository settings checks passed"
for scenario in success preflight-fail sibling flush-fail oom dump-fail timeout restart-fail check-fail; do
  dir="$root/$scenario"
  mkdir "$dir"
  code=0
  bash ./tests/backup.sh worker "$dir" "$scenario" >"$dir/log" 2>&1 || code=$?
  if [[ "$scenario" = success ]]; then
    if [[ "$code" != 0 ]]; then cat "$dir/log"; exit 1; fi
    test -f "$dir/state/.backup-ok"
    test ! -e "$dir/state/.backup-failed"
    grep -q 'restic check' "$dir/actions"
  else
    [[ "$code" != 0 ]]
    test -f "$dir/state/.backup-failed"
    test ! -e "$dir/state/.backup-ok"
  fi
  if [[ "$scenario" = preflight-fail ]]; then
    if grep -q ' stop ' "$dir/actions"; then exit 1; fi
  elif [[ "$scenario" = restart-fail ]]; then
    [[ "$code" = 70 ]]
    if grep -q ' up .* caddy$' "$dir/actions"; then exit 1; fi
  else
    grep -q ' up .* mongo redis$' "$dir/actions"
    grep -q ' up .* editor$' "$dir/actions"
    grep -q ' up .* caddy$' "$dir/actions"
  fi
  if [[ "$scenario" = timeout ]]; then [[ "$code" = 124 ]]; fi
  if [[ "$scenario" =~ ^(sibling|flush-fail|oom|dump-fail)$ ]]; then
    if grep -q 'restic backup' "$dir/actions"; then exit 1; fi
  fi
  [[ -z "$(find "$dir" -name '.tmp-backup.*')" ]]
  echo "Cold backup simulation passed: $scenario"
done
