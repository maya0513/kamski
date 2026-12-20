#!/usr/bin/env bash
set -u
APP_ROOT="$(pwd)"
PORT="${1:-9891}"
BASE="http://127.0.0.1:$PORT"
WORK="$(mktemp -d)"
CPID=""
CELLD_BIN=""
CONFIG=".kamski/internal/cloudflare/wrangler.jsonc"
DEV_VARS=".kamski/internal/cloudflare/.dev.vars"
DEV_VARS_BACKUP=""
# shellcheck disable=SC1091
source "$(dirname "$0")/smoke-lib.sh"

cleanup() {
  if [ -n "$CPID" ]; then kill "$CPID" 2>/dev/null; fi
  if [ -n "$CELLD_BIN" ]; then pkill -f "$CELLD_BIN dev $CONFIG" 2>/dev/null || true; fi
  if [ -n "$DEV_VARS_BACKUP" ]; then
    mv "$DEV_VARS_BACKUP" "$DEV_VARS"
  else
    rm -f "$DEV_VARS"
  fi
  rm -rf .kamski/internal/cloudflare/.celld "$WORK"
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
[ -f "$CONFIG" ]
report $? "build generates $CONFIG"
[ -f .kamski/internal/cloudflare/assets/_headers ]
report $? "generated assets carry _headers"
node -e '
const fs = require("node:fs");
const path = process.argv[1];
const text = fs.readFileSync(path, "utf8");
const config = JSON.parse(text.slice(text.indexOf("{")));
for (const entry of config.kv_namespaces ?? []) {
  entry.id = entry.binding.toLowerCase().replaceAll("_", "-");
}
fs.writeFileSync(path, text.slice(0, text.indexOf("{")) + JSON.stringify(config, null, 2) + "\n");
' "$CONFIG"
if grep -q nodejs_compat "$CONFIG"; then
  report 1 "generated wrangler.jsonc carries no nodejs_compat"
else
  report 0 "generated wrangler.jsonc carries no nodejs_compat"
fi
if [ -f "$DEV_VARS" ]; then
  DEV_VARS_BACKUP="$WORK/dev.vars"
  mv "$DEV_VARS" "$DEV_VARS_BACKUP"
fi
BINDINGS="$(node ../scripts/celld-dev-vars.ts "$APP_ROOT")"
echo "celld bindings: $BINDINGS"
CELLD_ESBUILD="$(node ../scripts/resolve-esbuild.mjs "$APP_ROOT")"
export CELLD_ESBUILD
boot_celld() {
  local clean_flag="$1"
  if [ "$clean_flag" = "clean" ]; then
    "$CELLD_BIN" dev "$CONFIG" --port "$PORT" --no-watch --clean >"$WORK/celld.log" 2>&1 &
  else
    "$CELLD_BIN" dev "$CONFIG" --port "$PORT" --no-watch >>"$WORK/celld.log" 2>&1 &
  fi
  CPID=$!
  UP=0
  if wait_up 120 "$CPID"; then
    UP=1
  fi
}
restart_runtime() {
  kill "$CPID" 2>/dev/null || true
  sleep 1
  pkill -f "$CELLD_BIN dev $CONFIG" 2>/dev/null || true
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
  RUNTIME_LABEL="celld"
source "$APP_ROOT/smoke/celld-checks.sh"
else
  status_is 200 /
fi
echo "celld smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
