#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
./node_modules/.bin/panda codegen
./node_modules/.bin/panda cssgen --outfile public/panda.css --watch &
PANDA_PID=$!
trap 'kill $PANDA_PID 2>/dev/null' EXIT INT TERM
./node_modules/.bin/kamski dev --port 8920
