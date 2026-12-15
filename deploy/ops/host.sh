# Sourced from the deploy root. Neither Docker errors nor missing labels mean "empty".
lab_host() {
  [[ "$(uname)" = Linux && -S /var/run/docker.sock ]] || { echo "Dedicated Linux VM with local Docker required." >&2; return 1; }
  [[ "$PWD" =~ ^/[a-zA-Z0-9./_-]+$ && "$PWD" = "$(pwd -P)" ]] || { echo "Use a physical path without spaces or punctuation." >&2; return 1; }
  unset DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE LAB_ROOT LAB_SOCKET SESSION_SECRET INVITE_TOKEN_SECRET
  export DOCKER_HOST=unix:///var/run/docker.sock
}
compose() { docker compose -f compose.yml -p ayaka-lab "$@"; }
lab_containers() {
  local mode=$1 rows id project directory service
  local -a flags=(--format '{{.ID}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Label "com.docker.compose.service"}}')
  if [[ "$mode" != offline ]]; then flags=(-a "${flags[@]}"); fi
  rows=$(timeout -k 5s 30s docker ps "${flags[@]}") || {
    echo "Cannot verify dedicated Docker daemon." >&2
    return 1
  }
  [[ -n "$rows" ]] || return 0
  while IFS='|' read -r id project directory service; do
    if [[ -z "$id" || "$mode" = fresh || "$project" != ayaka-lab || "$directory" != "$PWD" ]]; then
      echo "Unexpected container on daemon. Use a dedicated VM." >&2
      return 1
    fi
    case "$mode:$service" in
      offline:mongo|offline:redis|offline:kuma|up:mongo|up:mongo-init|up:redis|up:editor|up:caddy|up:kuma) ;;
      *) echo "Unexpected service or writer on daemon." >&2; return 1 ;;
    esac
  done <<< "$rows"
}
lab_env() {
  [[ -f .env && ! -L .env && "$(stat -c %a .env)" = 600 ]] &&
    grep -Fxq "LAB_ROOT=$PWD" .env &&
    grep -Fxq 'LAB_SOCKET=/var/run/docker.sock' .env || {
      echo "Check private .env (0600), deployment path and Docker socket." >&2
      return 1
    }
}
