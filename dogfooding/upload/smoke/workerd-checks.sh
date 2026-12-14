body_has "Photo Desk" "/"
body_has "Harbor at dawn" "/"
status_is 404 "/definitely-not-here"
ANON_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -X POST "$BASE/api/posts" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=image/png")"
[ "$ANON_CODE" = "401" ]
report $? "anonymous submission -> 401 (got $ANON_CODE)"
LOGIN_BODY="$(curl -s -c "$JAR" --max-time 15 -X POST "$BASE/api/login" \
  -H "content-type: application/json" \
  -d '{"email":"editor@photodesk.example","password":"smoke-editor-password"}')"
echo "$LOGIN_BODY" | grep -qF '"role":"editor"'
report $? "editor login returns the editor role"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
curl -s -b "$JAR" --max-time 15 "$BASE/api/me" | grep -qF '"id":"u-mina"'
report $? "D1 session identifies the editor"
POST_BODY="$(curl -s -b "$JAR" --max-time 15 -X POST "$BASE/api/posts" \
  -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "caption=Lanterns after rain." -F "editionSize=25" -F "featured=on" \
  -F "photo=@images/street-market.png;type=image/png")"
echo "$POST_BODY" | grep -qF '"id":"post-3"'
report $? "multipart submission is received as post-3"
echo "$POST_BODY" | grep -qF '"editionSize":25'
report $? "edition size is coerced to a number"
body_has "Night market" "/"
TYPE_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" \
  -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=text/plain")"
[ "$TYPE_CODE" = "400" ]
report $? "wrong photo type -> 400 (got $TYPE_CODE)"
head -c 900001 /dev/zero >"$WORK/big.png"
SIZE_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" \
  -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/big.png;type=image/png")"
[ "$SIZE_CODE" = "400" ]
report $? "oversized photo -> 400 (got $SIZE_CODE)"
HEADERS="$(curl -s --max-time 15 -D - -o /dev/null "$BASE/")"
printf '%s' "$HEADERS" | grep -qi "^content-security-policy:"
[ $? -ne 0 ]
report $? "csp false serves the page without a content security policy"
body_has "Desk ledger" /
THUMB="$(curl -s --max-time 15 -D - "$BASE/api/thumbnail/post-1")"
printf '%s' "$THUMB" | grep -qi "^content-type: image/svg+xml"
report $? "thumbnail card is served as SVG on workerd"
BATCH_BODY="$(curl -s -b "$JAR" --max-time 15 -X POST "$BASE/api/posts/batch" -H "x-csrf-token: $CSRF" \
  -F "title=Harbour series" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/studio-still.png;type=image/png")"
echo "$BATCH_BODY" | grep -qF '"batchId":"batch-1"'
report $? "batch submission is received as batch-1 on workerd"
echo "$BATCH_BODY" | grep -qF '"width":900'
report $? "batch submission records image dimensions on workerd"
cp images/street-market.png "$WORK/large.png"
truncate -s 850000 "$WORK/large.png"
LARGE_BODY="$(curl -s -b "$JAR" --max-time 15 -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Large frame" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/large.png;type=image/png")"
echo "$LARGE_BODY" | grep -qF '"photoSize":850000'
report $? "a large photo under the limit is accepted on workerd"
cp images/street-market.png "$WORK/huge.png"
truncate -s 10100000 "$WORK/huge.png"
HUGE_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" \
  -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Huge frame" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/huge.png;type=image/png")"
[ "$HUGE_CODE" = "413" ]
report $? "a body over the framework limit -> 413 (got $HUGE_CODE)"
restart_workerd
curl -s -b "$JAR" --max-time 15 "$BASE/api/me" | grep -qF '"id":"u-mina"'
report $? "D1 session survives the workerd restart"
LOGOUT_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" -c "$JAR" \
  -X POST "$BASE/api/logout" -H "x-csrf-token: $CSRF")"
[ "$LOGOUT_CODE" = "200" ]
report $? "logout -> 200 (got $LOGOUT_CODE)"
ME_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" "$BASE/api/me")"
[ "$ME_CODE" = "401" ]
report $? "destroyed session -> 401 (got $ME_CODE)"
