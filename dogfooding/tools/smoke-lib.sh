report() {
  if [ "$1" -eq 0 ]; then
    PASS=$((PASS + 1))
    echo "ok - $2"
  else
    FAIL=$((FAIL + 1))
    echo "NOT OK - $2"
  fi
}
status_is() {
  local want="$1"
  local path="$2"
  shift 2
  local got
  got="$(curl -s --max-time 15 -o /dev/null -w "%{http_code}" "$@" "$BASE$path")"
  [ "$got" = "$want" ]
  report $? "$path -> $want (got $got)"
}
body_has() {
  local needle="$1"
  local path="$2"
  shift 2
  local body
  body="$(curl -s --max-time 15 "$@" "$BASE$path")"
  case "$body" in
    *"$needle"*) report 0 "$path contains: $needle" ;;
    *) report 1 "$path contains: $needle" ;;
  esac
}
header_has() {
  local needle="$1"
  local path="$2"
  shift 2
  local headers
  headers="$(curl -s --max-time 15 -D - -o /dev/null "$@" "$BASE$path")"
  case "$headers" in
    *"$needle"*) report 0 "$path carries header: $needle" ;;
    *) report 1 "$path carries header: $needle" ;;
  esac
}
wait_up() {
  local attempts="$1"
  local pid="${2:-}"
  for _ in $(seq 1 "$attempts"); do
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      return 1
    fi
    if curl -s --max-time 2 -o /dev/null "$BASE/"; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}
wait_down() {
  local attempts="$1"
  for _ in $(seq 1 "$attempts"); do
    curl -s --max-time 2 -o /dev/null "$BASE/" || return 0
    sleep 0.25
  done
  return 1
}
check() {
  if [ "$1" = "$2" ]; then
    echo "ok - $3"
  else
    echo "NOT OK - $3 (want $1 got $2)"
    fail=1
  fi
}
wait_for() {
  local attempts="$1"
  local path="${2:-/}"
  for _ in $(seq 1 "$attempts"); do
    curl -s --max-time 2 -o /dev/null "$BASE$path" && return 0
    sleep 0.25
  done
  return 1
}
