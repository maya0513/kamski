status_generated_at() {
  curl -s "$BASE/status" | grep -o "Generated at: [0-9]*" | grep -o "[0-9]*"
}

body_has "Admin Console" /
body_has "Admin Console API" /openapi.json
body_has '"total":240' "/api/records?page=1&perPage=3"
status_is 302 /admin
status_is 401 /api/admin/stats

FIRST="$(status_generated_at)"
SECOND="$(status_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "status page is served from the D1 page cache ($FIRST = $SECOND)"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"admin@console.example","password":"smoke-admin-password"}' >"$WORK/admin-login.json"
grep -qF '"role":"admin"' "$WORK/admin-login.json"
report $? "admin login works on celld"
CSRF="$(csrf_token "__Host-kamski_csrf" "$JAR")"
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-admin"'
report $? "D1 session identifies the admin on celld"
curl -s -b "$JAR" "$BASE/admin" | grep -qF "Observation hooks"
report $? "admin dashboard renders hook statistics on celld"
curl -s -b "$JAR" -X POST "$BASE/api/admin/cache/invalidate" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"console-status"}' | grep -qF '"ok":true'
report $? "admin invalidates the D1 page cache tag on celld"
curl -s -b "$JAR" "$BASE/api/admin/audit" | grep -qF '"action":"cache.invalidate"'
report $? "audit log records the invalidation on celld"
curl -s -b "$JAR" "$BASE/api/admin/audit/export" | grep -qF "actor_id,actor_role,action"
report $? "audit log exports as CSV on celld"
THIRD="$(status_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the status page ($FIRST -> $THIRD)"

restart_runtime
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-admin"'
report $? "D1 session survives the celld restart"
AFTER_RESTART="$(status_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "D1 page cache survives the celld restart ($THIRD = $AFTER_RESTART)"
