#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
PORT=8911
pnpm run generate > /dev/null 2>&1 || { echo "NOT OK - generate"; exit 1; }
BASE="http://127.0.0.1:$PORT"
LOG="$(mktemp)"
PORT=$PORT API_KEY=smoke-key node src/bin.ts >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; rm -f "$LOG"' EXIT
for _ in $(seq 1 60); do
  curl -s --max-time 2 -o /dev/null "$BASE/host/health" && break
  sleep 0.25
done
fail=0
check() {
  if [ "$1" = "$2" ]; then echo "ok - $3"; else echo "NOT OK - $3 (want $1 got $2)"; fail=1; fi
}
check 200 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")" "host page"
check '{"host":"hono","status":"ok"}' "$(curl -s "$BASE/host/health")" "host health"
check '{"notes":3,"status":"ok"}' "$(curl -s "$BASE/api/health")" "kamski health"
case "$(curl -s "$BASE/api/notes?tag=garden")" in *'"total":1'*) check ok ok "filtered notes";; *) check ok ng "filtered notes";; esac
check 401 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/notes" -H 'content-type: application/json' -d '{"body":"x","tag":"field","title":"x"}')" "create without key"
check 201 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/notes" -H 'content-type: application/json' -H 'x-api-key: smoke-key' -d '{"body":"x","tag":"field","title":"x"}')" "create with key"
check '{"error":"host_not_found"}' "$(curl -s "$BASE/api/unknown")" "host fallthrough 404"
check '{"error":"not_found"}' "$(curl -s -X POST "$BASE/api/health")" "kamski method-mismatch 404"
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
