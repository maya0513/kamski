detail_generated_at() {
  curl -s "$BASE/books/the-last-ferry" | grep -o "Availability as of [0-9]*" | grep -o "[0-9]*"
}

desk_notice_count() {
  curl -s -b "$JAR" "$BASE/api/desk" | grep -o '"id":"overdue-' | grep -c .
}

wait_desk_has() {
  for _ in $(seq 1 40); do
    if curl -s -b "$JAR" "$BASE/api/desk" | grep -qF "$1"; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}

body_has "Maple Street Library" /
body_has "The Last Ferry" /books
body_has "18 of 18 titles shown" /books
body_has "Aoi Tanaka" /authors
body_has "Harbor Nights, volume 1" /books/the-last-ferry
body_has "All copies are out or held" /books/the-last-ferry
body_has "Maple Street Library API" /openapi.json
body_has "/api/books/{slug}/borrow" /openapi.json
body_has "/api/desk/overdue-notices" /openapi.json
body_has '"status":"ok"' /api/health
body_has '"activeLoans":3' /api/health
body_has '"total":18' /api/books
body_has '"total":9' "/api/books?category=fiction"
body_has '"total":15' "/api/books?available=true"
body_has '"slug":"the-last-ferry"' /api/books/the-last-ferry
body_has '"available":0' /api/books/the-last-ferry
body_has '"total":6' /api/authors
body_has '"total":9' /api/categories
status_is 404 /api/books/teapot
status_is 400 "/api/books?sort=random"
status_is 301 /catalog
status_is 200 /categories/mystery
body_has "The Locked Reading Room" /categories/mystery
status_is 404 /categories/outdoor
status_is 200 /authors/aoi-tanaka
status_is 404 /authors/nobody

status_is 302 /account
status_is 302 /desk
status_is 401 /api/me
status_is 401 /api/desk
status_is 401 /api/books/slow-roads/borrow -X POST

FIRST="$(detail_generated_at)"
SECOND="$(detail_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "book detail is served from the page cache ($FIRST = $SECOND)"

LIBRARIAN_LOGIN="$(login_as librarian@library.example quiet-stacks)"
CSRF="$(csrf_token)"
body_has '"overdueLoans":1' /api/desk -b "$JAR"
wait_desk_has '"sentNotices":1'
report $? "catch-up schedule delivers the overdue notice after startup"
status_is 403 /api/desk/overdue-notices -b "$JAR" -X POST
body_has '"email":"mina@library.example"' /api/desk -b "$JAR"
body_has "0 pending, 0 failed, 1 sent, 0 cancelled." /desk -b "$JAR"
body_has '"job":"queueOverdueNotices"' /api/desk/overdue-notices -b "$JAR" -X POST \
  -H "x-csrf-token: $CSRF"
sleep 1
NOTICE_COUNT="$(desk_notice_count)"
[ "$NOTICE_COUNT" = "1" ]
report $? "queueing overdue notices again records no duplicate ($NOTICE_COUNT)"
body_has '"sentNotices":1' /api/desk -b "$JAR"

MINA_LOGIN="$(login_as mina@library.example reading-card)"
echo "$MINA_LOGIN" | grep -qF '"role":"member"'
report $? "member login returns the member role"
CSRF="$(csrf_token)"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
body_has '"id":"u-mina"' /api/me -b "$JAR"
status_is 200 /account -b "$JAR"
body_has "days overdue" /account -b "$JAR"
status_is 302 /desk -b "$JAR"
status_is 403 /api/desk -b "$JAR"
body_has '"status":"overdue"' /api/my/loans -b "$JAR"
body_has '"fineYen":120' /api/loans/loan-1/return -b "$JAR" -X POST -H "x-csrf-token: $CSRF"
body_has '"available":0' /api/books/the-last-ferry

THEO_LOGIN="$(login_as theo@library.example reading-card)"
CSRF="$(csrf_token)"
body_has '"status":"ready"' /api/my/reservations -b "$JAR"
body_has '"status":"active"' /api/books/the-last-ferry/borrow -b "$JAR" -X POST \
  -H "x-csrf-token: $CSRF"
body_has '"status":"fulfilled"' /api/my/reservations -b "$JAR"
status_is 409 /api/books/slow-roads/reserve -b "$JAR" -X POST -H "x-csrf-token: $CSRF"

LIBRARIAN_LOGIN="$(login_as librarian@library.example quiet-stacks)"
echo "$LIBRARIAN_LOGIN" | grep -qF '"role":"librarian"'
report $? "librarian login returns the librarian role"
CSRF="$(csrf_token)"
body_has '"id":"u-librarian"' /api/me -b "$JAR"
body_has "Circulation desk" /desk -b "$JAR"
body_has '"overdueLoans":0' /api/desk -b "$JAR"
status_is 403 /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -d '{"tag":"books"}'
body_has '"ok":true' /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"tag":"books"}'
THIRD="$(detail_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the book detail ($FIRST -> $THIRD)"

restart_server
status_is 401 /api/me -b "$JAR"
body_has '"activeLoans":3' /api/health
AFTER_RESTART="$(detail_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "SQLite page cache survives the restart while sessions and loans reset ($THIRD = $AFTER_RESTART)"
LIBRARIAN_LOGIN="$(login_as librarian@library.example quiet-stacks)"
CSRF="$(csrf_token)"
body_has '"overdueLoans":1' /api/desk -b "$JAR"
body_has '"sentNotices":1' /api/desk -b "$JAR"
body_has '"job":"queueOverdueNotices"' /api/desk/overdue-notices -b "$JAR" -X POST \
  -H "x-csrf-token: $CSRF"
sleep 1
NOTICE_COUNT="$(desk_notice_count)"
[ "$NOTICE_COUNT" = "1" ]
report $? "persisted outbox records no duplicate after restart ($NOTICE_COUNT)"
body_has '"sentNotices":1' /api/desk -b "$JAR"

MINA_LOGIN="$(login_as mina@library.example reading-card)"
CSRF="$(csrf_token)"
status_is 200 /api/logout -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 /api/me -b "$JAR"
status_is 404 /definitely-not-here
body_has "404" /definitely-not-here
