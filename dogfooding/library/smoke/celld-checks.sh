detail_generated_at() {
  curl -s "$BASE/books/the-last-ferry" | grep -o "Availability as of [0-9]*" | grep -o "[0-9]*"
}

body_has "Maple Street Library" /
body_has "Maple Street Library API" /openapi.json
body_has '"total":18' /api/books
body_has '"status":"ok"' /api/health
status_is 302 /desk
status_is 401 /api/desk

FIRST="$(detail_generated_at)"
SECOND="$(detail_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "book detail is served from the KV page cache on celld ($FIRST = $SECOND)"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"librarian@library.example","password":"smoke-librarian-password"}' >"$WORK/librarian-login.json"
grep -qF '"role":"librarian"' "$WORK/librarian-login.json"
report $? "librarian login works on celld"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-librarian"'
report $? "in-memory session identifies the librarian on celld"
curl -s -b "$JAR" "$BASE/desk" | grep -qF "Circulation desk"
report $? "desk page renders on celld"
curl -s -b "$JAR" -X POST "$BASE/api/admin/cache/invalidate" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"books"}' | grep -qF '"ok":true'
report $? "librarian invalidates the KV page cache tag on celld"
THIRD="$(detail_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the book detail ($FIRST -> $THIRD)"

restart_celld
status_is 401 /api/me -b "$JAR"
body_has '"activeLoans":3' /api/health
AFTER_RESTART="$(detail_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "KV page cache survives the celld restart while sessions and loans reset ($THIRD = $AFTER_RESTART)"
