#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
BASE="http://127.0.0.1:8913"
LOG="$(mktemp)"
pnpm run build >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
./node_modules/.bin/kamski start --port 8913 >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; pkill -f "cli-entry.js start" 2>/dev/null; rm -f "$LOG"' EXIT
for _ in $(seq 1 80); do
  curl -s --max-time 2 -o /dev/null "$BASE/" && break
  sleep 0.25
done
fail=0
check() {
  if [ "$1" = "$2" ]; then echo "ok - $3"; else echo "NOT OK - $3 (want $1 got $2)"; fail=1; fi
}
PAGE="$(curl -s "$BASE/")"
case "$PAGE" in *"bg-paper"*"Reading List"*"The Last Ferry"*) check ok ok "page with tailwind classes";; *) check ok ng "page with tailwind classes";; esac
CSS="$(curl -s "$BASE/style.css")"
case "$CSS" in *".bg-paper"*) check ok ok "theme utility in served css";; *) check ok ng "theme utility in served css";; esac
case "$CSS" in *".bg-emerald-600"*) check ok ok "island utility in served css";; *) check ok ng "island utility in served css";; esac
case "$CSS" in *".max-w-2xl"*) check ok ok "route utility in served css";; *) check ok ng "route utility in served css";; esac
check '{"books":3,"status":"ok"}' "$(curl -s "$BASE/api/health")" "kamski health"
case "$(curl -s "$BASE/api/books?finished=true")" in *'"total":2'*) check ok ok "filtered books";; *) check ok ng "filtered books";; esac
[ -f dist/style.css ] && check ok ok "dist/style.css exists" || check ok ng "dist/style.css exists"
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
