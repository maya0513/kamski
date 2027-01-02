shop_counter() {
  curl -s --max-time 15 "$BASE/notice" | grep -o "Notice counter: [0-9]*" | grep -o "[0-9]*"
}
shop_invalidate() {
  curl -s --max-time 15 -b "$JAR" -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
    -H "x-csrf-token: $CSRF" -d '{"tag":"shop-notice"}' \
    "$BASE/api/admin/cache/invalidate" | grep -qF '"ok":true'
  report $? "admin invalidates the shop-notice tag"
}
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
status_is 404 /products/no-such-product
LOGIN_BODY="$(curl -s --max-time 15 -c "$JAR" -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"mina@corner-shop.example","password":"smoke-admin-password"}' "$BASE/api/login")"
echo "$LOGIN_BODY" | grep -qF '"role":"admin"'
report $? "admin login returns the admin role"
CSRF="$(csrf_token)"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
curl -s --max-time 15 -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-mina"'
report $? "D1 session identifies the admin"
curl -s --max-time 15 -b "$JAR" -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -H "x-csrf-token: $CSRF" \
  -H "idempotency-key: smoke-order-1" \
  -d '{"name":"Mina","address":"1 Corner Lane","couponCode":"WELCOME10","items":[{"slug":"canvas-tote","qty":1}]}' \
  "$BASE/api/orders" | grep -qF '"id":"order-1"'
report $? "checkout with a coupon places order-1"
curl -s --max-time 15 -D - -o /dev/null -b "$JAR" -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -H "x-csrf-token: $CSRF" -H "idempotency-key: smoke-order-1" \
  -d '{"name":"Mina","address":"1 Corner Lane","couponCode":"WELCOME10","items":[{"slug":"canvas-tote","qty":1}]}' \
  "$BASE/api/orders" | grep -qi "^idempotency-replayed: true"
report $? "repeating the checkout with the same key replays order-1"
shop_payment_webhook "smoke-payment-webhook-secret-0123456789"
curl -s --max-time 15 -b "$JAR" "$BASE/api/orders/order-1" | grep -qF '"status":"paid"'
report $? "order detail shows the paid status"
curl -s --max-time 15 -b "$JAR" "$BASE/api/orders/order-1" | grep -qF '"discount":240'
report $? "order detail shows the coupon discount"
curl -s --max-time 15 "$BASE/products/canvas-tote" | grep -qF "13 available"
report $? "stock decrements in D1"
shop_invalidate
FIRST="$(shop_counter)"
shop_invalidate
SECOND="$(shop_counter)"
[ -n "$FIRST" ] && [ -n "$SECOND" ] && [ "$SECOND" != "$FIRST" ]
report $? "cache invalidation moves the notice counter ($FIRST -> $SECOND)"
THIRD="$(shop_counter)"
[ "$THIRD" = "$SECOND" ]
report $? "notice page is served from the KV page cache ($SECOND = $THIRD)"
restart_runtime
curl -s --max-time 15 -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-mina"'
report $? "D1 session survives the $RUNTIME_LABEL restart"
AFTER_RESTART="$(shop_counter)"
[ "$AFTER_RESTART" = "$SECOND" ]
report $? "KV page cache survives the restart without re-running load ($SECOND = $AFTER_RESTART)"
curl -s --max-time 15 -b "$JAR" "$BASE/api/orders/order-1" | grep -qF '"id":"order-1"'
report $? "order history survives the restart in D1"
curl -s --max-time 15 "$BASE/products/canvas-tote" | grep -qF "13 available"
report $? "stock survives the restart in D1"
curl -s --max-time 15 -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"ren@corner-shop.example"}' "$BASE/api/password-reset/request" | grep -qF '"ok":true'
report $? "password reset request is accepted and queued for mail delivery"
curl -s --max-time 15 -X POST -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"nobody@corner-shop.example"}' "$BASE/api/password-reset/request" | grep -qF '"ok":true'
report $? "password reset request answers the same for an unknown email"
body_has "Enamel mug" "/products?category=kitchen&category=bags"
body_has "Showing 2 of 6 products" "/products?category=kitchen&category=bags"
body_has "No products match that filter" "/products?q=teapot"
status_is 400 "/products?utm_source=newsletter"
status_is 400 "/products?sort=random"
