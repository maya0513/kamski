#!/usr/bin/env bash
set -u
WORK="$(mktemp -d)"
APP_NAME="$(basename "$PWD")"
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

ln -sfn ../../../node_modules node_modules
if ../../../node_modules/.bin/cf deploy --dry-run >"$WORK/cf-dry-run.log" 2>&1; then
  report 0 "cf deploy dry run accepts the generated configuration"
else
  report 1 "cf deploy dry run accepts the generated configuration"
  cat "$WORK/cf-dry-run.log"
fi

CRON="$(grep -A2 '"crons"' wrangler.jsonc | grep -o '"[^"]* [^"]*"' | head -1 | tr -d '"')"
if [ -n "$CRON" ]; then
  PORT=8977
  BASE="http://127.0.0.1:$PORT"
  ../../../node_modules/.bin/wrangler dev --test-scheduled --port "$PORT" --config wrangler.jsonc \
    --var SESSION_SECRET:smoke-session-secret-value-0123456789abcdef \
    --var STORE_ENCRYPTION_SECRET:smoke-store-encryption-secret-0123456789 \
    --var PAYMENT_WEBHOOK_SECRET:smoke-payment-webhook-secret-0123456789 \
    --var ORIGIN:"$BASE" \
    --var DEMO_ADMIN_PASSWORD:smoke-admin-password \
    --var DEMO_MEMBER_PASSWORD:smoke-member-password \
    --var DEMO_EDITOR_PASSWORD:smoke-editor-password \
    --var DEMO_LIBRARIAN_PASSWORD:smoke-librarian-password \
    >"$WORK/wrangler-dev.log" 2>&1 &
  DEV_PID=$!
  if wait_up 120 "$DEV_PID" /api/health; then
    report 0 "wrangler dev serves the generated Worker"
    ENCODED_CRON="$(printf '%s' "$CRON" | sed 's/ /+/g')"
    SCHEDULED="$(curl -s --max-time 15 -w ' [%{http_code}]' "$BASE/__scheduled?cron=$ENCODED_CRON")"
    case "$SCHEDULED" in
      *"Ran scheduled event [200]"*) report 0 "scheduled handler runs for cron $CRON" ;;
      *) report 1 "scheduled handler runs for cron $CRON (got $SCHEDULED)" ;;
    esac
    if [ "$APP_NAME" = "admin" ]; then
      JAR="$WORK/jar.txt"
      login_as "admin@console.example" "smoke-admin-password" "$JAR" >"$WORK/login.json"
      SNAPSHOT=""
      for _ in $(seq 1 30); do
        if curl -s --max-time 15 -b "$JAR" "$BASE/api/admin/stats" | grep -qF '"snapshot":{"auditEntries"'; then
          SNAPSHOT=1
          break
        fi
        sleep 1
      done
      if grep -qF '"role":"admin"' "$WORK/login.json" && [ -n "$SNAPSHOT" ]; then
        report 0 "scheduled job recomputes the stats snapshot"
      else
        report 1 "scheduled job recomputes the stats snapshot"
      fi
    fi
  else
    report 1 "wrangler dev serves the generated Worker"
    cat "$WORK/wrangler-dev.log"
  fi
  kill "$DEV_PID" 2>/dev/null
  wait "$DEV_PID" 2>/dev/null
fi

echo "wrangler smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
