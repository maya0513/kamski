#!/usr/bin/env bash
set -u
APP_ROOT="$(pwd)"
PORT="${1:-9891}"
BASE="http://127.0.0.1:$PORT"
PASS=0
FAIL=0
WORK="$(mktemp -d)"
CPID=""
# shellcheck disable=SC1091
source "$(dirname "$0")/smoke-lib.sh"

cleanup() {
  if [ -n "$CPID" ]; then kill "$CPID" 2>/dev/null; fi
  pkill -f ""$CELLD_BIN" dev wrangler.celld.jsonc" 2>/dev/null || true
  rm -f wrangler.celld.jsonc
  rm -rf .celld "$WORK"
}
trap cleanup EXIT

if ! command -v mise >/dev/null 2>&1; then
  echo "celld smoke: mise is not installed; celld is provided by the repository mise.toml"
  exit 2
fi
CELLD_BIN="$(cd ../.. && mise which celld 2>/dev/null || true)"
if [ -z "$CELLD_BIN" ] || [ ! -x "$CELLD_BIN" ]; then
  echo "celld smoke: celld is not installed; run mise install in the repository root"
  exit 2
fi
"$CELLD_BIN" --version
if ./node_modules/.bin/kamski build >"$WORK/build.log" 2>&1; then
  report 0 "kamski build"
else
  report 1 "kamski build"
  cat "$WORK/build.log"
  echo "celld smoke: $PASS passed, $FAIL failed"
  exit 1
fi
BINDINGS="$(node ../tools/celld-config.ts "$APP_ROOT")"
echo "celld bindings: $BINDINGS"
CELLD_ESBUILD="$(node ../tools/resolve-esbuild.mjs "$APP_ROOT")"
export CELLD_ESBUILD
boot_celld() {
  local clean_flag="$1"
  if [ "$clean_flag" = "clean" ]; then
    "$CELLD_BIN" dev wrangler.celld.jsonc --port "$PORT" --no-watch --clean >"$WORK/celld.log" 2>&1 &
  else
    "$CELLD_BIN" dev wrangler.celld.jsonc --port "$PORT" --no-watch >>"$WORK/celld.log" 2>&1 &
  fi
  CPID=$!
  UP=0
  if wait_up 120 "$CPID"; then
    UP=1
  fi
}
restart_celld() {
  kill "$CPID" 2>/dev/null || true
  sleep 1
  pkill -f ""$CELLD_BIN" dev wrangler.celld.jsonc" 2>/dev/null || true
  wait_down 40 || true
  boot_celld keep
  [ "$UP" -eq 1 ]
  report $? "celld reboots on the same local state"
}
boot_celld clean
if [ "$UP" -eq 1 ]; then
  report 0 "celld boots the generated Worker"
else
  report 1 "celld boots the generated Worker"
  cat "$WORK/celld.log"
  echo "celld smoke: $PASS passed, $FAIL failed"
  exit 1
fi
JAR="$WORK/cookies.txt"
if [ -f "$APP_ROOT/smoke/celld-checks.sh" ]; then
  # shellcheck disable=SC1091
  source "$APP_ROOT/smoke/celld-checks.sh"
else
  status_is 200 /
fi
echo "celld smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
