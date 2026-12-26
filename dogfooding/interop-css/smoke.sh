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
CSP="$(curl -s -D - -o /dev/null "$BASE/" | tr -d '\r' | grep -i '^content-security-policy:')"
case "$CSP" in *"style-src 'self';"*) check ok ok "strict style-src served";; *) check ok ng "strict style-src served";; esac
case "$CSP" in *"style-src 'self' 'unsafe-inline'"*) check ok ng "style-src carries no unsafe-inline";; *) check ok ok "style-src carries no unsafe-inline";; esac
for page in / /vanilla /panda /stylex; do
  BODY="$(curl -s "$BASE$page")"
  case "$BODY" in *' style="'*) check ok ng "no inline style attribute on $page";; *) check ok ok "no inline style attribute on $page";; esac
done

kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
pkill -f "cli-entry.js start" 2>/dev/null
wait_down 40
INPUT_BACKUP="$(mktemp)"
cp routes/panda.tsx "$INPUT_BACKUP"
trap 'kill $PID 2>/dev/null; pkill -f "cli-entry.js dev" 2>/dev/null; cp "$INPUT_BACKUP" routes/panda.tsx; rm -f "$LOG" "$INPUT_BACKUP"' EXIT
./node_modules/.bin/kamski dev --port 8920 >"$LOG" 2>&1 &
PID=$!
wait_up 80 "$PID" /
for page in / /vanilla /panda /stylex; do
  BODY="$(curl -s "$BASE$page")"
  case "$BODY" in *'/assets/client.css'*) check ok ok "dev client css linked on $page";; *) check ok ng "dev client css linked on $page";; esac
done
DEV_CSS="$(curl -s "$BASE/assets/client.css")"
case "$DEV_CSS" in *"11, 22, 33"*|*"#0b1621"*) check ok ok "dev css modules rule in served css";; *) check ok ng "dev css modules rule in served css";; esac
case "$DEV_CSS" in *".gallery-shell"*) check ok ok "dev native css rule in served css";; *) check ok ng "dev native css rule in served css";; esac
case "$DEV_CSS" in *"77, 88, 99"*|*"77,88,99"*|*"#4d5863"*) check ok ok "dev vanilla-extract rule in served css";; *) check ok ng "dev vanilla-extract rule in served css";; esac
case "$DEV_CSS" in *"131, 142, 153"*|*"131,142,153"*|*"#838e99"*) check ok ok "dev stylex rule in served css";; *) check ok ng "dev stylex rule in served css";; esac
DEV_CSP="$(curl -s -D - -o /dev/null "$BASE/" | tr -d '\r' | grep -i '^content-security-policy:')"
case "$DEV_CSP" in *"style-src 'self';"*) check ok ok "dev strict style-src served";; *) check ok ng "dev strict style-src served";; esac
PANDA="$(curl -s "$BASE/panda.css")"
case "$PANDA" in *"101, 112, 123"*|*"#65707b"*) check ok ok "dev serves the generated panda stylesheet";; *) check ok ng "dev serves the generated panda stylesheet";; esac
sed -i.bak 's/rgb(101, 112, 123)/rgb(12, 34, 56)/g' routes/panda.tsx && rm -f routes/panda.tsx.bak
DEV_PANDA=""
for _ in $(seq 1 160); do
  DEV_PANDA="$(curl -s "$BASE/panda.css")"
  case "$DEV_PANDA" in *"12, 34, 56"*|*"#0c2238"*) break;; esac
  sleep 0.25
done
case "$DEV_PANDA" in *"12, 34, 56"*|*"#0c2238"*) check ok ok "dev regenerates the panda stylesheet on input change";; *) check ok ng "dev regenerates the panda stylesheet on input change";; esac
cp "$INPUT_BACKUP" routes/panda.tsx
[ "$fail" -eq 0 ] || cat "$LOG"
exit "$fail"
