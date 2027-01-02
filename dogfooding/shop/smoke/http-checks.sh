shop_payment_webhook() {
  PAYMENT_BODY='{"amount":2160,"eventId":"evt-smoke-1","orderId":"order-1","type":"payment.succeeded"}'
  PAYMENT_SIGNATURE="$(BODY="$PAYMENT_BODY" SECRET="$1" node -e 'const c=require("crypto");process.stdout.write("sha256="+c.createHmac("sha256",process.env.SECRET).update(process.env.BODY).digest("hex"))')"
  curl -s --max-time 15 -X POST -H "content-type: application/json" -H "x-payment-signature: $PAYMENT_SIGNATURE" \
    -d "$PAYMENT_BODY" "$BASE/api/webhooks/payment" | grep -qF '"status":"paid"'
  report $? "signed payment webhook marks order-1 paid"
}
body_has "Corner Shop" /
body_has "Canvas tote bag" /products
body_has "14 available" /products/canvas-tote
body_has "out of stock" /products/wooden-stool
status_is 404 /products/no-such-product
body_has '"status":"ok"' /api/health
curl -s -X POST "$BASE/api/cart/quote" -H "content-type: application/json" \
  -d '{"items":[{"slug":"canvas-tote","qty":2}]}' | grep -qF '"total":4800'
report $? "cart quote prices two tote bags at 4800"
status_is 302 /account
status_is 401 /api/login -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"mina@corner-shop.example","password":"wrong"}'
curl -s -c "$WORK/member.jar" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"ren@corner-shop.example","password":"basket"}' >/dev/null
MEMBER_CSRF="$(csrf_token "kamski_csrf" "$WORK/member.jar")"
status_is 403 /api/admin/cache/invalidate -b "$WORK/member.jar" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $MEMBER_CSRF" \
  -d '{"tag":"shop-notice"}'
LOGIN_BODY="$(curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"mina@corner-shop.example","password":"awning"}')"
echo "$LOGIN_BODY" | grep -qF '"role":"admin"'
report $? "admin login returns the admin role"
CSRF="$(csrf_token)"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
body_has '"id":"u-mina"' /api/me -b "$JAR"
status_is 403 /api/orders -b "$JAR" -X POST -H "content-type: application/json" \
  -d '{"name":"Mina","address":"1 Corner Lane","items":[{"slug":"canvas-tote","qty":1}]}'
body_has '"code":"WELCOME10"' /api/coupons
curl -s -X POST "$BASE/api/cart/quote" -H "content-type: application/json" \
  -d '{"couponCode":"WELCOME10","items":[{"slug":"canvas-tote","qty":1}]}' | grep -qF '"total":2160'
report $? "cart quote applies the WELCOME10 coupon"
body_has '"id":"order-1"' /api/orders -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H "idempotency-key: smoke-order-1" \
  -d '{"name":"Mina","address":"1 Corner Lane","couponCode":"WELCOME10","items":[{"slug":"canvas-tote","qty":1}]}'
curl -s -D - -o /dev/null -b "$JAR" -X POST "$BASE/api/orders" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H "idempotency-key: smoke-order-1" \
  -d '{"name":"Mina","address":"1 Corner Lane","couponCode":"WELCOME10","items":[{"slug":"canvas-tote","qty":1}]}' \
  | grep -qi "^idempotency-replayed: true"
report $? "repeating the checkout with the same key replays order-1"
body_has "order-1" /account -b "$JAR"
body_has '"total":1' "/api/orders?page=1&perPage=10" -b "$JAR"
body_has '"status":"placed"' /api/orders/order-1 -b "$JAR"
shop_payment_webhook "corner-shop-development-payment-webhook-secret"
body_has '"status":"paid"' /api/orders/order-1 -b "$JAR"
body_has "13 available" /products/canvas-tote
body_has '"id":"order-2"' /api/orders -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H "idempotency-key: smoke-order-2" \
  -d '{"name":"Mina","address":"1 Corner Lane","items":[{"slug":"enamel-mug","qty":1}]}'
body_has '"status":"cancelled"' /api/orders/order-2/cancel -b "$JAR" -X POST \
  -H "x-csrf-token: $CSRF"
body_has "8 available" /products/enamel-mug
body_has '"ok":true' /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"tag":"shop-notice"}'
FIRST="$(curl -s "$BASE/notice" | grep -o "Notice counter: [0-9]*" | grep -o "[0-9]*")"
body_has '"ok":true' /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"tag":"shop-notice"}'
SECOND="$(curl -s "$BASE/notice" | grep -o "Notice counter: [0-9]*" | grep -o "[0-9]*")"
[ -n "$FIRST" ] && [ -n "$SECOND" ] && [ "$SECOND" != "$FIRST" ]
report $? "cache invalidation moves the notice counter ($FIRST -> $SECOND)"
THIRD="$(curl -s "$BASE/notice" | grep -o "Notice counter: [0-9]*" | grep -o "[0-9]*")"
[ "$THIRD" = "$SECOND" ]
report $? "notice page is served from the page cache ($SECOND = $THIRD)"
restart_server
body_has '"id":"u-mina"' /api/me -b "$JAR"
body_has '"id":"order-1"' /api/orders/order-1 -b "$JAR"
body_has "13 available" /products/canvas-tote
AFTER_RESTART="$(curl -s "$BASE/notice" | grep -o "Notice counter: [0-9]*" | grep -o "[0-9]*")"
[ "$AFTER_RESTART" = "$SECOND" ]
report $? "page cache survives the restart without re-running load ($SECOND = $AFTER_RESTART)"
status_is 200 /api/logout -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 /api/me -b "$JAR"
body_has "Forgot your password?" /forgot-password
body_has "Request a new link" /reset-password
body_has '"ok":true' /api/password-reset/request -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"ren@corner-shop.example"}'
body_has '"ok":true' /api/password-reset/request -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"nobody@corner-shop.example"}'
status_is 400 /api/password-reset/confirm -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"token":"no-such-token","password":"whatever-password"}'
grep -q '"queue": "shop-jobs"' .kamski/internal/cloudflare/wrangler.jsonc
report $? "generated wrangler config declares the jobs queue"
grep -q "dead_letter_queue" .kamski/internal/cloudflare/wrangler.jsonc
[ $? -ne 0 ]
report $? "generated wrangler config keeps no dead letter queue"
body_has "Enamel mug" "/products?category=kitchen&category=bags"
body_has "Showing 2 of 6 products" "/products?category=kitchen&category=bags"
body_has "No products match that filter" "/products?q=teapot"
status_is 400 "/products?utm_source=newsletter"
status_is 400 "/products?sort=random"
