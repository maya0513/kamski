#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"
pnpm run generate > /dev/null 2>&1 || { echo "NOT OK - generate"; exit 1; }
fail=0
check() {
  if [ "$1" = "$2" ]; then echo "ok - $3"; else echo "NOT OK - $3 (want $1 got $2)"; fail=1; fi
}
grep -q '"openapi": "3.1.0"' openapi.json && check ok ok "openapi.json version" || check ok ng "openapi.json version"
grep -q '"/api/books/{slug}"' openapi.json && check ok ok "openapi.json detail path" || check ok ng "openapi.json detail path"
grep -q '"name": "openapi_session"' openapi.json && check ok ok "session cookie scheme" || check ok ng "session cookie scheme"
grep -q '"/api/books": {' generated/api.d.ts && check ok ok "generated paths type" || check ok ng "generated paths type"
grep -q '"x-csrf-token": string' generated/api.d.ts && check ok ok "generated csrf header type" || check ok ng "generated csrf header type"
grep -q 'subtitle?: string' generated/api.d.ts && check ok ok "generated optional field type" || check ok ng "generated optional field type"
exit "$fail"
