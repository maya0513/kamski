#!/usr/bin/env sh
set -u
cd "$(dirname "$0")"
./node_modules/.bin/tailwindcss -i styles/input.css -o public/style.css --watch &
TAILWIND_PID=$!
trap 'kill $TAILWIND_PID 2>/dev/null' EXIT INT TERM
./node_modules/.bin/kamski dev --port 8913
