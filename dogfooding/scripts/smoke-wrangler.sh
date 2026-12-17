#!/usr/bin/env bash
set -u
WORK="$(mktemp -d)"
# shellcheck disable=SC1091
source "$(dirname "$0")/smoke-lib.sh"

cleanup() {
  rm -rf "$WORK"
}
trap cleanup EXIT

if ./node_modules/.bin/kamski build >"$WORK/build.log" 2>&1; then
  report 0 "kamski build"
else
  report 1 "kamski build"
  cat "$WORK/build.log"
  echo "wrangler smoke: $PASS passed, $FAIL failed"
  exit 1
fi

cd .kamski/internal/cloudflare || exit 1
if ../../../node_modules/.bin/wrangler deploy --dry-run --config wrangler.jsonc >"$WORK/dry-run.log" 2>&1; then
  report 0 "wrangler bundles the generated Worker and assets (dry run)"
else
  report 1 "wrangler bundles the generated Worker and assets (dry run)"
  cat "$WORK/dry-run.log"
fi
if grep -q -- "--dry-run: exiting now" "$WORK/dry-run.log"; then
  report 0 "wrangler dry run exits without deploying"
else
  report 1 "wrangler dry run exits without deploying"
fi

echo "wrangler smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
