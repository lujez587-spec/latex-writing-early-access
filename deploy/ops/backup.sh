# Sourced by ops/snapshot. The caller holds the lock and has checked the daemon.
check_repository_env() {
  # Check every assignment without evaluating the file or logging its contents.
  awk -F= '
    /^[[:space:]]*(#|$)/ { next }
    $1 !~ /^(RESTIC_REPOSITORY|RESTIC_PASSWORD|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_DEFAULT_REGION)$/ { bad=1 }
    ++seen[$1] > 1 || $0 !~ /^[A-Z_]+=[^[:space:]]/ || /\r/ { bad=1 }
    $1 == "RESTIC_REPOSITORY" && $0 !~ /^RESTIC_REPOSITORY=s3:https:\/\/[^[:space:]\/]+\/[^[:space:]]+$/ { bad=1 }
    END { exit (bad || !seen["RESTIC_REPOSITORY"] || !seen["RESTIC_PASSWORD"] ||
                !seen["AWS_ACCESS_KEY_ID"] || !seen["AWS_SECRET_ACCESS_KEY"]) }
  ' "$1"
}
limited_compose() {
  local limit=$1
  shift
  timeout -k 15s "$limit" docker compose -p ayaka-lab -f compose.yml "$@"
}
service_state() {
  local id
  id=$(limited_compose 30s ps -aq "$1") || return 1
  [[ -n "$id" ]] || return 1
  timeout -k 5s 15s docker inspect -f "$2" "$id"
}
resume_services() {
  # Stop on the first unhealthy dependency. Never open the edge after a failed restart.
  limited_compose 180s up -d --no-deps --no-recreate --wait --wait-timeout 150 mongo redis &&
    limited_compose 390s up -d --no-deps --no-recreate --wait --wait-timeout 360 editor &&
    limited_compose 120s up -d --no-deps --no-recreate --wait --wait-timeout 90 caddy
}
finish_snapshot() {
  local rc=$? cid
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if [[ -s "$tmpdir/restic.cid" ]]; then
    cid=$(cat "$tmpdir/restic.cid")
    if [[ "$cid" =~ ^[0-9a-f]{64}$ ]]; then
      # The client may have timed out before the engine removed this exact job.
      timeout -k 5s 20s docker rm -f "$cid" >/dev/null 2>&1
    fi
  fi
  if [[ "$stopped" = yes ]] && ! resume_services; then
    echo 'Service recovery failed. Inspect the lab immediately.' >&2
    rc=70
  fi
  rm -f "$tmpdir/restic.cid" "$tmpdir/sharelatex.archive.gz"
  rmdir "$tmpdir" || rc=1
  if [[ "$operation" = backup && "$rc" != 0 ]]; then
    touch state/.backup-failed
    echo "Backup incomplete (exit $rc). Check service health and repository." >&2
  fi
  exit "$rc"
}
editor_stopped_cleanly() {
  local state log
  state=$(service_state editor '{{.State.Status}}:{{.State.ExitCode}}:{{.State.OOMKilled}}:{{.State.Error}}') || return 1
  case "$state" in
    exited:0:false:) return 0 ;;
    exited:2:false:)
      # In this pinned image, /sbin/my_init handles SIGTERM as KeyboardInterrupt
      # and returns 2 after shutdown. Check this stop's hooks, not just its code.
      log=$(limited_compose 30s logs --no-log-prefix --no-color --since "$1" editor) || return 1
      [[ "$log" != *'failed with exit code'* &&
         "$log" == *'pre_shutdown.d/00_close_site'*'pre_shutdown.d/01_flush_document_updater'*'pre_shutdown.d/02_flush_project_history'*'post_shutdown.d/10_syslog-ng.shutdown'*'Init system aborted.'* ]]
      ;;
    *) return 1 ;;
  esac
}
cold_backup() {
  local svc path shutdown_start
  for svc in caddy editor mongo redis; do
    test "$(service_state "$svc" '{{.State.Health.Status}}')" = healthy
  done
  for path in state/editor/data state/configdb state/mongo/WiredTiger state/redis/appendonlydir; do test -e "$path"; done
  limited_compose 30s exec -T mongo mongodump --version >/dev/null
  # Check remote access before the maintenance window.
  restic snapshots >/dev/null
  stopped=yes
  limited_compose 150s stop -t 120 caddy
  shutdown_start=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  limited_compose 150s stop -t 120 editor
  lab_containers offline
  editor_stopped_cleanly "$shutdown_start" || { echo "Editor shutdown could not be verified." >&2; return 1; }
  limited_compose 330s exec -T mongo mongodump --db sharelatex --archive --gzip >"$tmpdir/sharelatex.archive.gz"
  test -s "$tmpdir/sharelatex.archive.gz"
  timeout -k 5s 120s gzip -t "$tmpdir/sharelatex.archive.gz"
  limited_compose 150s stop -t 120 redis mongo
  for svc in redis mongo; do
    test "$(service_state "$svc" '{{.State.Status}}:{{.State.ExitCode}}')" = exited:0
  done
  mounts=(-v "$PWD/state/editor:/state/editor:ro" -v "$PWD/state/mongo:/state/mongo:ro"
    -v "$PWD/state/configdb:/state/configdb:ro" -v "$PWD/state/redis:/state/redis:ro"
    -v "$PWD/.env:/secrets/lab.env:ro" -v "$tmpdir/sharelatex.archive.gz:/dump/sharelatex.archive.gz:ro")
  restic backup --host ayaka-lab --tag offline /state/editor /state/mongo /state/configdb /state/redis /secrets/lab.env /dump/sharelatex.archive.gz
  mounts=()
  stopped=no
  resume_services || { echo 'Service recovery failed. Inspect the lab immediately.' >&2; return 70; }
  restic check
  touch state/.backup-ok
  rm -f state/.backup-failed
}
