#!/usr/bin/env bash
set -u
APP_ROOT="$(pwd)"
PORT="${1:-8791}"
BASE="http://127.0.0.1:$PORT"
PASS=0
FAIL=0
WORK="$(mktemp -d)"
WPID=""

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
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@" "$BASE$path")"
  [ "$code" = "$want" ]
  report $? "GET $path -> $want (got $code)"
}
body_has() {
  local needle="$1"
  local path="$2"
  shift 2
  local body
  body="$(curl -s --max-time 15 "$@" "$BASE$path")"
  case "$body" in
    *"$needle"*) report 0 "GET $path contains $needle" ;;
    *) report 1 "GET $path contains $needle" ;;
  esac
}
cleanup() {
  if [ -n "$WPID" ]; then kill "$WPID" 2>/dev/null; fi
  rm -rf "$WORK"
}
trap cleanup EXIT

if ./node_modules/.bin/kamski build >"$WORK/build.log" 2>&1; then
  report 0 "kamski build"
else
  report 1 "kamski build"
  cat "$WORK/build.log"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi
if [ -f .kamski/cloudflare/cloudflare.config.ts ]; then
  report 0 "generated cloudflare.config.ts exists"
else
  report 1 "generated cloudflare.config.ts exists"
fi
if grep -q "nodejs_compat" .kamski/cloudflare/cloudflare.config.ts; then
  report 1 "generated config has no nodejs_compat"
else
  report 0 "generated config has no nodejs_compat"
fi
if ! WORKERD_BIN="$(node ../tools/run-workerd-smoke.ts "$APP_ROOT" "$WORK" "$PORT" | tail -n 1)"; then
  report 1 "bundle the generated Worker"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi
boot_workerd() {
  "$WORKERD_BIN" serve --experimental "$WORK/config.capnp" >>"$WORK/workerd.log" 2>&1 &
  WPID=$!
  UP=0
  for _ in $(seq 1 80); do
    if ! kill -0 "$WPID" 2>/dev/null; then
      break
    fi
    if curl -s -o /dev/null --max-time 2 "$BASE/"; then
      UP=1
      break
    fi
    sleep 0.25
  done
}
restart_workerd() {
  kill "$WPID" 2>/dev/null || true
  for _ in $(seq 1 40); do
    curl -s -o /dev/null --max-time 2 "$BASE/" || break
    sleep 0.25
  done
  boot_workerd
  [ "$UP" -eq 1 ]
  report $? "workerd reboots on the same storage"
}
boot_workerd
if [ "$UP" -eq 1 ]; then
  report 0 "workerd boots the generated Worker"
else
  report 1 "workerd boots the generated Worker"
  cat "$WORK/workerd.log"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi
JAR="$WORK/cookies.txt"
# shellcheck disable=SC1091
source "$APP_ROOT/smoke/workerd-checks.sh"
echo "workerd smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
