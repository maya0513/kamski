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
# shellcheck disable=SC1091
source "$(dirname "$0")/smoke-lib.sh"

start_server() {
  ORIGIN="http://localhost:8080" ./node_modules/.bin/kamski start >>"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  wait_up 80 "$SERVER_PID"
}
stop_server() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  pkill -f "cli-entry.js start" 2>/dev/null || true
  wait_down 40 || true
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

rm -rf "$APP_ROOT/.data"
./node_modules/.bin/kamski build >>"$SERVER_LOG" 2>&1
report $? "kamski build"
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
