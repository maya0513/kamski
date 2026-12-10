#!/usr/bin/env bash
set -u
APP_ROOT="$(pwd)"
exec 9>"/tmp/kamski-dogfooding-smoke.lock"
flock 9
BASE="http://127.0.0.1:8080"
SERVER_LOG="$(mktemp)"
JAR="$(mktemp)"
WORK="$(mktemp -d)"
SERVER_PID=""
PASS=0
FAIL=0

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
  curl -s --max-time 15 "$@" "$BASE$path" | grep -qF "$needle"
  report $? "$path contains: $needle"
}
start_server() {
  ./node_modules/.bin/kamski start >>"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 80); do
    if curl -s --max-time 2 -o /dev/null "$BASE/"; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}
stop_server() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  pkill -f "cli-entry.js start" 2>/dev/null || true
  for _ in $(seq 1 40); do
    curl -s --max-time 2 -o /dev/null "$BASE/" || break
    sleep 0.25
  done
}
restart_server() {
  stop_server
  start_server
  report $? "server restarts"
}
cleanup() {
  stop_server
  rm -rf "$WORK" "$JAR" "$SERVER_LOG"
}
trap cleanup EXIT

if start_server; then
  report 0 "kamski start boots"
else
  report 1 "kamski start boots"
  cat "$SERVER_LOG"
  echo "smoke: $PASS passed, $FAIL failed"
  exit 1
fi
# shellcheck disable=SC1091
source "$APP_ROOT/smoke/http-checks.sh"
echo "smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
