body_has "Photo Desk" "/"
body_has "Harbor at dawn" "/"
body_has "Submit a photo" "/submit"
body_has "Demo accounts" "/login"
status_is 404 "/definitely-not-here"
status_is 401 "/api/posts" -X POST \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@images/street-market.png;type=image/png"
status_is 401 "/api/login" -X POST -H "content-type: application/json" \
  -d '{"email":"editor@photodesk.example","password":"wrong"}'
LOGIN_BODY="$(curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" \
  -d '{"email":"editor@photodesk.example","password":"darkroom"}')"
echo "$LOGIN_BODY" | grep -qF '"role":"editor"'
report $? "editor login returns the editor role"
CSRF="$(awk -F'\t' '$6 == "kamski_csrf" { print $7 }' "$JAR")"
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
head -c 200001 /dev/zero >"$WORK/big.png"
status_is 400 "/api/posts" -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "photo=@$WORK/big.png;type=image/png"
status_is 400 "/api/posts" -b "$JAR" -X POST -H "x-csrf-token: $CSRF" \
  -F "title=Night market" -F "photographer=Rin Sato" -F "contact=rin@example.org" \
  -F "editionSize=abc" \
  -F "photo=@images/street-market.png;type=image/png"
status_is 403 "/api/logout" -b "$JAR" -X POST
restart_server
body_has '"id":"u-mina"' "/api/me" -b "$JAR"
status_is 200 "/api/logout" -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 "/api/me" -b "$JAR"
