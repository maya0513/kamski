#!/usr/bin/env bash
# Boots the app with `kamski start` and exercises the main flows over HTTP.
# Run after `kamski build` (the start command rebuilds anyway). Requires curl.
set -u
cd "$(dirname "$0")/.."

BASE="http://127.0.0.1:8080"
SERVER_LOG="$(mktemp)"
JAR="$(mktemp)"
WORK="$(mktemp -d)"

./node_modules/.bin/kamski start >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  pkill -f "cli-entry.js start" 2>/dev/null || true
  rm -rf "$WORK" "$JAR" "$SERVER_LOG"
}
trap cleanup EXIT

for _ in $(seq 1 60); do
  if curl -sf "$BASE/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

PASS=0
FAIL=0
report() {
  if [ "$1" -eq 0 ]; then
    PASS=$((PASS + 1))
    echo "ok - $2"
  else
    FAIL=$((FAIL + 1))
    echo "NOT OK - $2"
  fi
}
status_is() {
  local want="$1"
  local url="$2"
  shift 2
  local got
  got="$(curl -s -o /dev/null -w "%{http_code}" "$@" "$url")"
  [ "$got" = "$want" ]
  report $? "$url -> $want (got $got)"
}
body_has() {
  local needle="$1"
  local url="$2"
  shift 2
  curl -s "$@" "$url" | grep -qF "$needle"
  report $? "$url contains: $needle"
}

# Area 1: articles, feed, sitemap
body_has "Saurus Institute" "$BASE/"
body_has "How to read a bonebed" "$BASE/notes"
body_has "first field season" "$BASE/notes/first-field-season"
body_has "<rss" "$BASE/notes.xml"
body_has "/specimens/tyrannosaurus" "$BASE/sitemap.xml"

# Area 2: specimen catalog
body_has "Specimen catalog" "$BASE/specimens"
body_has "Tyrannosaurus rex" "$BASE/specimens/tyrannosaurus"
body_has '"total":2' "$BASE/api/specimens?era=Cretaceous&diet=carnivore"
body_has '"total":3' "$BASE/api/specimens?maxLength=3"
body_has '"page":2' "$BASE/api/research/specimens?page=2&perPage=4"
body_has "Saurus Institute API" "$BASE/openapi.json"

# Area 3: shop and cart endpoints
body_has "14 available" "$BASE/shop/plush-trex"
body_has "out of stock" "$BASE/shop/skeleton-model"
status_is 404 "$BASE/shop/no-such-product"
curl -s -X POST "$BASE/api/cart/quote" -H "content-type: application/json" \
  -d '{"items":[{"slug":"plush-trex","qty":2}]}' | grep -qF '"total":7600'
report $? "cart quote prices two plush toys at 7600"

# Login flow: bad credentials, then a real session
status_is 401 "$BASE/api/login" -X POST -H "content-type: application/json" \
  -d '{"email":"ada@saurus.example","password":"wrong"}'
LOGIN_BODY="$(curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"ada@saurus.example","password":"amber"}')"
echo "$LOGIN_BODY" | grep -qF '"role":"admin"'
report $? "admin login returns the admin role"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
body_has '"id":"u-ada"' "$BASE/api/me" -b "$JAR"
status_is 403 "$BASE/api/orders" -b "$JAR" -X POST -H "content-type: application/json" \
  -d '{"name":"Ada","address":"1 Fossil Way","items":[{"slug":"plush-trex","qty":1}]}'
body_has '"id":"order-1"' "$BASE/api/orders" -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"name":"Ada","address":"1 Fossil Way","items":[{"slug":"plush-trex","qty":1}]}'
body_has "order-1" "$BASE/account" -b "$JAR"
status_is 200 "$BASE/api/logout" -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 "$BASE/api/me" -b "$JAR"

# Area 4: live dig (streaming SSR + SSE)
body_has "Crew on site" "$BASE/live"
LIVE_HEADERS="$(curl -s -D - -o "$WORK/live.html" "$BASE/live")"
NONCE="$(echo "$LIVE_HEADERS" | grep -i "^content-security-policy:" | sed -E "s/.*'nonce-([^']+)'.*/\1/" | tr -d '\r')"
[ -n "$NONCE" ]
report $? "live page is served with a nonce content security policy"
grep -qF "<script nonce=\"$NONCE\">globalThis.__kamskiAsync=" "$WORK/live.html"
report $? "live page swap script carries the CSP nonce"
grep -qF "<script nonce=\"$NONCE\">globalThis.__kamskiAsync(0)</script>" "$WORK/live.html"
report $? "live page patch script carries the CSP nonce"
SSE_OUT="$(curl -sN --max-time 4 "$BASE/api/dig/events" || true)"
echo "$SSE_OUT" | grep -q "event: discovery"
report $? "SSE stream emits discovery events"
[ "$(echo "$SSE_OUT" | grep -c "event: discovery")" -ge 2 ]
report $? "SSE stream emits more than one event"

# Area 5: appraisal upload
body_has '"id":"appraisal-1"' "$BASE/api/appraisals" -X POST \
  -F "submitter=Rin Sato" -F "contact=rin@example.org" -F "fossilName=a tooth" \
  -F "lengthCm=45" -F "willingToLend=on" \
  -F "photo=@images/field-guide.png;type=image/png"
body_has '"lengthCm":45' "$BASE/api/appraisals" -X POST \
  -F "submitter=Rin Sato" -F "contact=rin@example.org" -F "fossilName=a tooth" \
  -F "lengthCm=45" -F "willingToLend=on" \
  -F "photo=@images/field-guide.png;type=image/png"
body_has '"willingToLend":true' "$BASE/api/appraisals" -X POST \
  -F "submitter=Rin Sato" -F "contact=rin@example.org" -F "fossilName=a tooth" \
  -F "lengthCm=45" -F "willingToLend=on" \
  -F "photo=@images/field-guide.png;type=image/png"
status_is 400 "$BASE/api/appraisals" -X POST \
  -F "submitter=Rin Sato" -F "contact=rin@example.org" -F "fossilName=a tooth" \
  -F "photo=@images/field-guide.png;type=text/plain"
head -c 300001 /dev/zero >"$WORK/big.png"
status_is 400 "$BASE/api/appraisals" -X POST \
  -F "submitter=Rin Sato" -F "contact=rin@example.org" -F "fossilName=a tooth" \
  -F "photo=@$WORK/big.png;type=image/png"

# Area 6: admin protection, page cache, hooks-driven dashboard
status_is 302 "$BASE/admin"
curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"kenji@saurus.example","password":"fern"}' >/dev/null
status_is 302 "$BASE/admin" -b "$JAR"
curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"ada@saurus.example","password":"amber"}' >"$WORK/login.json"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
body_has "Admin dashboard" "$BASE/admin" -b "$JAR"
body_has "Requests seen" "$BASE/admin" -b "$JAR"

FIRST="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
SECOND="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
[ "$FIRST" = "$SECOND" ]
report $? "park status is served from the page cache ($FIRST = $SECOND)"
body_has '"ok":true' "$BASE/api/admin/cache/invalidate" -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"tag":"park-status"}'
THIRD="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
[ "$THIRD" != "$FIRST" ]
report $? "cache invalidation moves the counter ($FIRST -> $THIRD)"

# Middleware, custom 404, image variants
status_is 301 "$BASE/home"
curl -s -D - -o /dev/null "$BASE/shop/plush-trex" | grep -qi "x-saurus-institute: dogfooding"
report $? "middleware stamps the institute header on dynamic pages"
body_has "404 — extinct" "$BASE/definitely-not-here"
status_is 404 "$BASE/definitely-not-here"
status_is 200 "$BASE/images/amber-pendant-320w.webp"
status_is 404 "$BASE/shop" -X POST

# Restart persistence: the SQLite session store keeps the session across a restart
curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"ada@saurus.example","password":"amber"}' >/dev/null
body_has '"id":"u-ada"' "$BASE/api/me" -b "$JAR"
kill "$SERVER_PID" 2>/dev/null || true
pkill -f "cli-entry.js start" 2>/dev/null || true
for _ in $(seq 1 40); do
  curl -sf "$BASE/api/health" >/dev/null 2>&1 || break
  sleep 0.25
done
curl -sf "$BASE/api/health" >/dev/null 2>&1
[ $? -ne 0 ]
report $? "server stopped for the restart check"
./node_modules/.bin/kamski start >>"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 60); do
  if curl -sf "$BASE/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done
body_has '"id":"u-ada"' "$BASE/api/me" -b "$JAR"
AFTER_RESTART="$(curl -s "$BASE/status" | grep -o "Visitor counter: [0-9]*" | grep -o "[0-9]*")"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "page cache survives the restart without re-running load ($THIRD = $AFTER_RESTART)"

echo "smoke: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
