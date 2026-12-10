#!/usr/bin/env bash
# Smoke test for the generated Cloudflare Worker on a real workerd process.
# The Node-side cloudflare tests cannot see problems that only appear under
# workerd (a stray node: import in the Worker graph, for example), so this
# script bundles the generated Worker, boots it with a plain workerd config
# (no compatibility flags, in particular no nodejs_compat), and probes the
# main routes. Requires pnpm install: wrangler supplies the workerd binary
# and vite-plus supplies rolldown, both resolved by tools/run-workerd-smoke.ts.
set -u
cd "$(dirname "$0")/.."

PORT=8791
BASE="http://127.0.0.1:$PORT"
PASS=0
FAIL=0
WORK="$(mktemp -d)"
WPID=""

cleanup() {
  if [ -n "$WPID" ]; then kill "$WPID" 2>/dev/null; fi
  rm -rf "$WORK"
}
trap cleanup EXIT

report() { # report <0|1> <label>
  if [ "$1" -eq 0 ]; then
    PASS=$((PASS + 1))
    echo "ok - $2"
  else
    FAIL=$((FAIL + 1))
    echo "NOT OK - $2"
  fi
}

status_is() { # status_is <expected> <path>
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$BASE$2")"
  [ "$code" = "$1" ]
  report $? "GET $2 -> $1 (got $code)"
}

body_has() { # body_has <needle> <path>
  local body
  body="$(curl -s --max-time 15 "$BASE$2")"
  case "$body" in
    *"$1"*) report 0 "GET $2 contains $1" ;;
    *) report 1 "GET $2 contains $1" ;;
  esac
}

echo "== build =="
if ./node_modules/.bin/kamski build >"$WORK/build.log" 2>&1; then
  report 0 "kamski build"
else
  report 1 "kamski build"
  cat "$WORK/build.log"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi

echo "== generated config premise =="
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

echo "== boot on workerd =="
if ! WORKERD_BIN="$(node tools/run-workerd-smoke.ts "$WORK" "$PORT" | tail -n 1)"; then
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
boot_workerd
if [ "$UP" -eq 1 ]; then
  report 0 "workerd boots the generated Worker"
else
  report 1 "workerd boots the generated Worker"
  cat "$WORK/workerd.log"
  echo "workerd smoke: $PASS passed, $FAIL failed"
  exit 1
fi

echo "== pages =="
status_is 200 /
body_has "Saurus Institute" /
status_is 200 /notes

echo "== streaming page /live =="
body_has "Crew on site" /live
curl -s --max-time 15 -D "$WORK/live-headers.txt" -o "$WORK/live-body.html" "$BASE/live"
NONCE="$(grep -i '^content-security-policy:' "$WORK/live-headers.txt" | sed -E "s/.*'nonce-([^']+)'.*/\1/" | tr -d '\r' | head -1)"
if [ -n "$NONCE" ]; then
  report 0 "live CSP header carries a nonce"
else
  report 1 "live CSP header carries a nonce"
fi
if grep -qF "<script nonce=\"$NONCE\">globalThis.__kamskiAsync=" "$WORK/live-body.html"; then
  report 0 "live swap script nonce matches the CSP header"
else
  report 1 "live swap script nonce matches the CSP header"
fi
if grep -qF "<script nonce=\"$NONCE\">globalThis.__kamskiAsync(0)</script>" "$WORK/live-body.html"; then
  report 0 "live patch script nonce matches the CSP header"
else
  report 1 "live patch script nonce matches the CSP header"
fi
TIMES="$(curl -s -o /dev/null --max-time 15 -w '%{time_starttransfer} %{time_total}' "$BASE/live")"
STREAM_FLAG="$(echo "$TIMES" | awk '{ print ($2 - $1 >= 0.3) ? 0 : 1 }')"
report "$STREAM_FLAG" "live streams (first byte well before the full body: $TIMES)"

echo "== endpoints =="
status_is 200 /api/specimens
body_has '"total":' /api/specimens
SSE="$(curl -sN --max-time 4 "$BASE/api/dig/events" || true)"
case "$SSE" in
  *"event: discovery"*) report 0 "dig events stream typed discovery events" ;;
  *) report 1 "dig events stream typed discovery events" ;;
esac
case "$SSE" in
  *'"find":'*) report 0 "dig events carry the declared payload shape" ;;
  *) report 1 "dig events carry the declared payload shape" ;;
esac
EVENT_COUNT="$(printf '%s' "$SSE" | grep -c "event: discovery" || true)"
if [ "$EVENT_COUNT" -ge 2 ]; then
  report 0 "dig events keep streaming ($EVENT_COUNT events)"
else
  report 1 "dig events keep streaming ($EVENT_COUNT events)"
fi

echo "== kv page cache and session survive a workerd restart =="
STATUS_FIRST="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
STATUS_SECOND="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
[ -n "$STATUS_FIRST" ] && [ "$STATUS_FIRST" = "$STATUS_SECOND" ]
report $? "park status is served from the kv page cache ($STATUS_FIRST = $STATUS_SECOND)"
JAR="$WORK/cookies.txt"
curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"ada@saurus.example","password":"amber"}' >/dev/null
ME_BEFORE="$(curl -s -b "$JAR" "$BASE/api/me")"
case "$ME_BEFORE" in
  *'"id":"u-ada"'*) report 0 "login session reads back through kv" ;;
  *) report 1 "login session reads back through kv" ;;
esac
kill "$WPID" 2>/dev/null
for _ in $(seq 1 40); do
  curl -s -o /dev/null --max-time 2 "$BASE/" || break
  sleep 0.25
done
boot_workerd
if [ "$UP" -eq 1 ]; then
  report 0 "workerd reboots on the same kv storage"
else
  report 1 "workerd reboots on the same kv storage"
  cat "$WORK/workerd.log"
fi
ME_AFTER="$(curl -s -b "$JAR" "$BASE/api/me")"
case "$ME_AFTER" in
  *'"id":"u-ada"'*) report 0 "session survives the workerd restart through kv" ;;
  *) report 1 "session survives the workerd restart through kv" ;;
esac
STATUS_AFTER="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
[ "$STATUS_AFTER" = "$STATUS_FIRST" ]
report $? "page cache survives the workerd restart through kv ($STATUS_FIRST = $STATUS_AFTER)"

echo "workerd smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
