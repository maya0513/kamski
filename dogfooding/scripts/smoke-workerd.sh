#!/usr/bin/env bash
set -u
APP_ROOT="$(pwd)"
PORT="${1:-8791}"
BASE="http://127.0.0.1:$PORT"
WORK="$(mktemp -d)"
WPID=""
# shellcheck disable=SC1091
source "$(dirname "$0")/smoke-lib.sh"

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
if [ -f .kamski/internal/cloudflare/cloudflare.config.ts ]; then
  report 0 "generated cloudflare.config.ts exists"
else
  report 1 "generated cloudflare.config.ts exists"
fi
if grep -q "nodejs_compat" .kamski/internal/cloudflare/cloudflare.config.ts; then
  report 1 "generated config has no nodejs_compat"
else
  report 0 "generated config has no nodejs_compat"
fi
if ! WORKERD_BIN="$(node ../scripts/run-workerd-smoke.ts "$APP_ROOT" "$WORK" "$PORT" | tail -n 1)"; then
  report 1 "bundle the generated Worker"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi
boot_workerd() {
  "$WORKERD_BIN" serve --experimental "$WORK/config.capnp" >>"$WORK/workerd.log" 2>&1 &
  WPID=$!
  UP=0
  if wait_up 80 "$WPID"; then
    UP=1
  fi
}
restart_runtime() {
  kill "$WPID" 2>/dev/null || true
  wait_down 40 || true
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
RUNTIME_LABEL="workerd"
source "$APP_ROOT/smoke/workerd-checks.sh"
echo "workerd smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
