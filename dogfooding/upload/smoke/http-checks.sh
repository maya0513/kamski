body_has "Photo Desk" "/"
body_has "Harbor at dawn" "/"
body_has "Submit a photo" "/submit"
body_has "Demo accounts" "/login"
status_is 404 "/definitely-not-here"
status_is 401 "/api/posts" -X POST \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=image/png"
status_is 401 "/api/login" -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"editor@photodesk.example","password":"wrong"}'
LOGIN_BODY="$(curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"editor@photodesk.example","password":"darkroom"}')"
echo "$LOGIN_BODY" | grep -qF '"role":"editor"'
report $? "editor login returns the editor role"
CSRF="$(csrf_token)"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
body_has '"id":"u-mina"' "/api/me" -b "$JAR"
status_is 403 "/api/posts" -b "$JAR" -X POST \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=image/png"
POST_BODY="$(curl -s -b "$JAR" -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "caption=Lanterns after rain." -F "editionSize=25" -F "featured=on" \
  -F "photo=@images/street-market.png;type=image/png")"
echo "$POST_BODY" | grep -qF '"id":"post-3"'
report $? "multipart submission is received as post-3"
echo "$POST_BODY" | grep -qF '"editionSize":25'
report $? "edition size is coerced to a number"
echo "$POST_BODY" | grep -qF '"featured":true'
report $? "featured flag is coerced to a boolean"
body_has "Night market" "/"
status_is 400 "/api/posts" -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=text/plain"
head -c 900001 /dev/zero >"$WORK/big.png"
status_is 400 "/api/posts" -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/big.png;type=image/png"
status_is 400 "/api/posts" -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "editionSize=abc" \
  -F "photo=@images/street-market.png;type=image/png"
HEADERS="$(curl -s --max-time 15 -D - -o /dev/null "$BASE/")"
printf '%s' "$HEADERS" | grep -qi "^content-security-policy:"
[ $? -ne 0 ]
report $? "csp false serves the page without a content security policy"
body_has "Desk ledger" /
body_has "1600" /
THUMB="$(curl -s --max-time 15 -D - "$BASE/api/thumbnail/post-1")"
printf '%s' "$THUMB" | grep -qi "^content-type: image/svg+xml"
report $? "thumbnail card is served as SVG"
printf '%s' "$THUMB" | grep -q "Harbor at dawn"
report $? "thumbnail card names the photo"
status_is 404 /api/thumbnail/post-99
BATCH_BODY="$(curl -s -b "$JAR" -X POST "$BASE/api/posts/batch" -H "x-csrf-token: $CSRF" \
  -F "title=Harbour series" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/studio-still.png;type=image/png")"
echo "$BATCH_BODY" | grep -qF '"batchId":"batch-1"'
report $? "batch submission is received as batch-1"
echo "$BATCH_BODY" | grep -qF '"count":2'
report $? "batch submission records both photos"
echo "$BATCH_BODY" | grep -qF '"width":900'
report $? "batch submission records image dimensions"
echo "$BATCH_BODY" | grep -qF '"thumbnailUrl":"/api/thumbnail/post-4"'
report $? "batch submission links thumbnail cards"
body_has "Harbour series 1 of 2" /
cp images/street-market.png "$WORK/large.png"
truncate -s 850000 "$WORK/large.png"
LARGE_BODY="$(curl -s -b "$JAR" -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Large frame" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/large.png;type=image/png")"
echo "$LARGE_BODY" | grep -qF '"photoSize":850000'
report $? "a large photo under the limit is accepted"
head -c 64 /dev/zero >"$WORK/fake.png"
FAKE_BODY="$(curl -s -b "$JAR" -X POST "$BASE/api/posts" -H "x-csrf-token: $CSRF" \
  -F "title=Fake frame" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/fake.png;type=image/png")"
echo "$FAKE_BODY" | grep -qF '"error":"unreadable_image"'
report $? "a photo that is not really a PNG is rejected"
cp images/street-market.png "$WORK/huge.png"
truncate -s 10100000 "$WORK/huge.png"
status_is 413 /api/posts -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Huge frame" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/huge.png;type=image/png"
status_is 400 /api/posts/batch -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Too many" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/street-market.png;type=image/png" \
  -F "photos=@images/street-market.png;type=image/png"
for n in 1 2 3 4; do cp images/street-market.png "$WORK/heavy$n.png"; truncate -s 1600000 "$WORK/heavy$n.png"; done
HEAVY_BODY="$(curl -s -b "$JAR" -X POST "$BASE/api/posts/batch" -H "x-csrf-token: $CSRF" \
  -F "title=Too heavy" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photos=@$WORK/heavy1.png;type=image/png" \
  -F "photos=@$WORK/heavy2.png;type=image/png" \
  -F "photos=@$WORK/heavy3.png;type=image/png" \
  -F "photos=@$WORK/heavy4.png;type=image/png")"
echo "$HEAVY_BODY" | grep -qF '"error":"batch_too_large"'
report $? "a batch over the total size is rejected"
status_is 403 "/api/logout" -b "$JAR" -X POST
restart_server
body_has '"id":"u-mina"' "/api/me" -b "$JAR"
status_is 200 "/api/logout" -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 "/api/me" -b "$JAR"
