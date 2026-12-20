status_generated_at() {
  curl -s "$BASE/status" | grep -o "Generated at: [0-9]*" | grep -o "[0-9]*"
}

body_has "Admin Console" /
body_has "Admin Console API" /openapi.json
body_has '"total":240' "/api/records?page=2&perPage=4"
body_has '"status":"ok"' /api/health
status_is 302 /admin
status_is 401 /api/me
status_is 401 /api/admin/stats

FIRST="$(status_generated_at)"
SECOND="$(status_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "status page is served from the D1 page cache ($FIRST = $SECOND)"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"member@console.example","password":"smoke-member-password"}' >"$WORK/member-login.json"
grep -qF '"role":"member"' "$WORK/member-login.json"
report $? "member login works on workerd"
MEMBER_ADMIN_CODE="$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/admin")"
[ "$MEMBER_ADMIN_CODE" = "302" ]
report $? "member is redirected away from /admin (got $MEMBER_ADMIN_CODE)"
MEMBER_STATS_CODE="$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/admin/stats")"
[ "$MEMBER_STATS_CODE" = "403" ]
report $? "member is forbidden from admin stats (got $MEMBER_STATS_CODE)"

curl -s -c "$JAR" -X POST "$BASE/api/login" -H "content-type: application/json" -H "cf-connecting-ip: 203.0.113.10" \
  -d '{"email":"admin@console.example","password":"smoke-admin-password"}' >"$WORK/admin-login.json"
grep -qF '"role":"admin"' "$WORK/admin-login.json"
report $? "admin login works on workerd"
CSRF="$(csrf_token "__Host-kamski_csrf" "$JAR")"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-admin"'
report $? "D1 session identifies the admin"
curl -s -b "$JAR" "$BASE/admin" | grep -qF "Admin dashboard"
report $? "admin dashboard renders on workerd"
curl -s -b "$JAR" "$BASE/api/admin/stats" | grep -qF '"records":240'
report $? "admin stats respond on workerd"
curl -s -b "$JAR" -X POST "$BASE/api/admin/jobs" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"job":"recomputeStats"}' | grep -qF '"job":"recomputeStats"'
report $? "admin enqueues a job on the queue binding"
SNAPSHOT_OK=1
for _ in $(seq 1 50); do
  if curl -s -b "$JAR" "$BASE/api/admin/stats" | grep -qF '"snapshot":{"auditEntries"'; then
    SNAPSHOT_OK=0
    break
  fi
  sleep 0.2
done
report $SNAPSHOT_OK "queue consumer runs the enqueued job on workerd"
curl -s -b "$JAR" -X POST "$BASE/api/admin/cache/invalidate" \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"console-status"}' | grep -qF '"ok":true'
report $? "admin invalidates the D1 page cache tag"
curl -s -b "$JAR" "$BASE/api/admin/audit" | grep -qF '"action":"cache.invalidate"'
report $? "audit log records the invalidation"
curl -s -b "$JAR" "$BASE/api/admin/audit/export" | grep -qF "actor_id,actor_role,action"
report $? "audit log exports as CSV"
THIRD="$(status_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the status page ($FIRST -> $THIRD)"

restart_runtime
curl -s -b "$JAR" "$BASE/api/me" | grep -qF '"id":"u-admin"'
report $? "D1 session survives the workerd restart"
ADMIN_CODE="$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/admin")"
[ "$ADMIN_CODE" = "200" ]
report $? "admin dashboard still reachable after restart (got $ADMIN_CODE)"
AFTER_RESTART="$(status_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "D1 page cache survives the workerd restart ($THIRD = $AFTER_RESTART)"
