#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ../scripts/smoke-lib.sh
BASE="http://127.0.0.1:8920"
LOG="$(mktemp)"
pnpm run build >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
./node_modules/.bin/kamski start --port 8920 >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; pkill -f "cli-entry.js start" 2>/dev/null; rm -f "$LOG"' EXIT
wait_up 80 "" /
fail=0
for page in / /vanilla /panda /stylex; do
  BODY="$(curl -s "$BASE$page")"
  case "$BODY" in *'/assets/client.css'*) check ok ok "client css linked on $page";; *) check ok ng "client css linked on $page";; esac
done
CSS="$(curl -s "$BASE/assets/client.css")"
case "$CSS" in *"#0b1621"*) check ok ok "css modules rule in served css";; *) check ok ng "css modules rule in served css";; esac
case "$CSS" in *".gallery-shell"*) check ok ok "native css rule in served css";; *) check ok ng "native css rule in served css";; esac
case "$CSS" in *"77,88,99"*|*"#4d5863"*) check ok ok "vanilla-extract rule in served css";; *) check ok ng "vanilla-extract rule in served css";; esac
case "$CSS" in *"131,142,153"*|*"#838e99"*) check ok ok "stylex rule in served css";; *) check ok ng "stylex rule in served css";; esac
PANDA="$(curl -s "$BASE/panda.css")"
case "$PANDA" in *"101, 112, 123"*|*"#65707b"*) check ok ok "panda rule in served css";; *) check ok ng "panda rule in served css";; esac
check '{"approaches":4,"status":"ok"}' "$(curl -s "$BASE/api/health")" "kamski health"
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
