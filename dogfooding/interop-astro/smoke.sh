#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
BASE="http://127.0.0.1:8912"
LOG="$(mktemp)"
pnpm run build >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
HOST=127.0.0.1 PORT=8912 node ./dist/server/entry.mjs >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; rm -f "$LOG"' EXIT
for _ in $(seq 1 80); do
  curl -s --max-time 2 -o /dev/null "$BASE/" && break
  sleep 0.25
done
fail=0
check() {
  if [ "$1" = "$2" ]; then echo "ok - $3"; else echo "NOT OK - $3 (want $1 got $2)"; fail=1; fi
}
case "$(curl -s "$BASE/")" in *"Trail Log"*"Riverbank Loop"*) check ok ok "astro page";; *) check ok ng "astro page";; esac
check '{"hikes":3,"status":"ok"}' "$(curl -s "$BASE/api/health")" "kamski health"
case "$(curl -s "$BASE/api/hikes?minKm=9")" in *'"total":2'*) check ok ok "filtered hikes";; *) check ok ng "filtered hikes";; esac
check 401 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/hikes" -H 'content-type: application/json' -d '{"difficulty":"easy","km":2,"name":"Meadow Walk"}')" "create without key"
check 201 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/hikes" -H 'content-type: application/json' -H 'x-api-key: trail-log-dev-key' -d '{"difficulty":"easy","km":2,"name":"Meadow Walk"}')" "create with key"
case "$(curl -s "$BASE/")" in *"Meadow Walk"*) check ok ok "page sees created hike";; *) check ok ng "page sees created hike";; esac
check '{"error":"host_not_found"}' "$(curl -s "$BASE/api/unknown")" "host fallthrough 404"
check '{"error":"not_found"}' "$(curl -s -X POST "$BASE/api/health")" "kamski method-mismatch 404"
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
