# Kuma Push secrets are read from private files and passed to curl via stdin.
kuma_push() {
  local file=$1 status=$2 message=$3 token
  [[ -f "$file" && ! -L "$file" && "$(stat -c %a "$file")" = 600 ]] || return 1
  read -r token < "$file" || return 1
  [[ "$token" =~ ^[a-zA-Z0-9_-]+$ && "$message" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
  printf 'url = "http://127.0.0.1:3001/api/push/%s?status=%s&msg=%s"\n' "$token" "$status" "$message" |
    curl -q -fsS --max-time 10 --noproxy '*' --config - >/dev/null
}
backup_status() {
  local now=$1 previous=$2 failed=$3
  if [[ "$failed" = yes ]]; then
    echo 'down backup-failed'
  elif (( previous <= 0 || previous > now || now - previous >= 26 * 3600 )); then
    echo 'down backup-missing-or-stale'
  else
    echo 'up backup-current'
  fi
}
