detail_generated_at() {
  curl -s "$BASE/books/the-last-ferry" | grep -o "Availability as of [0-9]*" | grep -o "[0-9]*"
}

header_has "x-maple-street-library: dogfooding" /
header_has "x-maple-street-library: dogfooding" /style.css
body_has "Maple Street Library" /
body_has "Maple Street Library API" /openapi.json
body_has '"total":18' /api/books
body_has '"status":"ok"' /api/health
body_has '"available":0' /api/books/the-last-ferry
status_is 302 /desk
status_is 401 /api/me
status_is 401 /api/desk
status_is 301 /catalog

FIRST="$(detail_generated_at)"
SECOND="$(detail_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "book detail is served from the KV page cache ($FIRST = $SECOND)"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"mina@library.example","password":"smoke-member-password"}' >"$WORK/member-login.json"
grep -qF '"role":"member"' "$WORK/member-login.json"
report $? "member login works on workerd"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-mina"'
report $? "in-memory session identifies the member"
curl -s -b "$JAR" -X POST -H "x-csrf-token: $CSRF" "$BASE/api/loans/loan-1/return" \
  | grep -qF '"fineYen":120'
report $? "returning the overdue loan charges the fine on workerd"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"theo@library.example","password":"smoke-member-password"}' >"$WORK/theo-login.json"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
curl -s -b "$JAR" "$BASE/api/my/reservations" | grep -qF '"status":"ready"'
report $? "the return promoted the reservation to a ready hold"
curl -s -b "$JAR" -X POST -H "x-csrf-token: $CSRF" "$BASE/api/books/the-last-ferry/borrow" \
  | grep -qF '"status":"active"'
report $? "the ready hold borrows the returned copy"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"librarian@library.example","password":"smoke-librarian-password"}' >"$WORK/librarian-login.json"
grep -qF '"role":"librarian"' "$WORK/librarian-login.json"
report $? "librarian login works on workerd"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
curl -s -b "$JAR" "$BASE/api/desk" | grep -qF '"activeLoans":3'
report $? "desk overview responds on workerd"
curl -s -b "$JAR" -X POST "$BASE/api/admin/cache/invalidate" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"books"}' | grep -qF '"ok":true'
report $? "librarian invalidates the KV page cache tag"
THIRD="$(detail_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the book detail ($FIRST -> $THIRD)"

restart_workerd
status_is 401 /api/me -b "$JAR"
body_has '"activeLoans":3' /api/health
AFTER_RESTART="$(detail_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "KV page cache survives the workerd restart while sessions and loans reset ($THIRD = $AFTER_RESTART)"
