#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ../scripts/smoke-lib.sh
BASE="http://127.0.0.1:8913"
LOG="$(mktemp)"
pnpm run build >"$LOG" 2>&1 || { cat "$LOG"; exit 1; }
./node_modules/.bin/kamski start --port 8913 >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; pkill -f "cli-entry.js start" 2>/dev/null; rm -f "$LOG"' EXIT
wait_up 80 "" /
fail=0
PAGE="$(curl -s "$BASE/")"
case "$PAGE" in *"bg-paper"*"Reading List"*"The Last Ferry"*) check ok ok "page with tailwind classes";; *) check ok ng "page with tailwind classes";; esac
CSS="$(curl -s "$BASE/style.css")"
case "$CSS" in *".bg-paper"*) check ok ok "theme utility in served css";; *) check ok ng "theme utility in served css";; esac
case "$CSS" in *".bg-emerald-600"*) check ok ok "island utility in served css";; *) check ok ng "island utility in served css";; esac
case "$CSS" in *".max-w-2xl"*) check ok ok "route utility in served css";; *) check ok ng "route utility in served css";; esac
check '{"books":3,"status":"ok"}' "$(curl -s "$BASE/api/health")" "kamski health"
case "$(curl -s "$BASE/api/books?finished=true")" in *'"total":2'*) check ok ok "filtered books";; *) check ok ng "filtered books";; esac
[ -f dist/style.css ] && check ok ok "dist/style.css exists" || check ok ng "dist/style.css exists"
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
pkill -f "cli-entry.js start" 2>/dev/null
wait_down 40
INPUT_BACKUP="$(mktemp)"
cp styles/input.css "$INPUT_BACKUP"
trap 'kill $PID 2>/dev/null; pkill -f "cli-entry.js dev" 2>/dev/null; cp "$INPUT_BACKUP" styles/input.css; rm -f "$LOG" "$INPUT_BACKUP"' EXIT
./node_modules/.bin/kamski dev --port 8913 >"$LOG" 2>&1 &
PID=$!
wait_up 80 "$PID" /
CSS="$(curl -s "$BASE/style.css")"
case "$CSS" in *".bg-paper"*) check ok ok "dev serves the generated stylesheet";; *) check ok ng "dev serves the generated stylesheet";; esac
sed -i.bak 's/#faf7f0/#123456/' styles/input.css && rm -f styles/input.css.bak
DEV_CSS=""
for _ in $(seq 1 120); do
  DEV_CSS="$(curl -s "$BASE/style.css")"
  case "$DEV_CSS" in *"#123456"*) break;; esac
  sleep 0.25
done
case "$DEV_CSS" in *"#123456"*) check ok ok "dev regenerates the stylesheet on input change";; *) check ok ng "dev regenerates the stylesheet on input change";; esac
cp "$INPUT_BACKUP" styles/input.css
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
