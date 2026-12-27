status_generated_at() {
  curl -s "$BASE/status" | grep -o "Generated at: [0-9]*" | grep -o "[0-9]*"
}

body_has "Admin Console" /
body_has "Access review" /records
body_has "Admin Console API" /openapi.json
body_has "/api/admin/cache/invalidate" /openapi.json
body_has '"status":"ok"' /api/health
body_has '"total":240' "/api/records?page=2&perPage=4"
body_has '"id":"record-5"' "/api/records?page=2&perPage=4"
body_has '"total":82' "/api/records?status=active"
body_has '"title":"Escalation contacts"' /api/records/record-4
body_has '"id":"record-240"' "/api/records?page=60&perPage=4"
body_has '"totalPages":60' "/api/records?page=60&perPage=4"
body_has '"total":77' "/api/records?q=robin%20chen&perPage=50"
body_has "page 12 of 12" "/records?page=12"
status_is 404 /api/records/record-9999
status_is 400 "/api/records?page=0"

status_is 302 /admin
status_is 302 /account
status_is 401 /api/me
status_is 401 /api/admin/stats
status_is 401 /api/admin/cache/invalidate -X POST -H "content-type: application/json" \
  -d '{"tag":"console-status"}'

FIRST="$(status_generated_at)"
SECOND="$(status_generated_at)"
[ -n "$FIRST" ] && [ "$FIRST" = "$SECOND" ]
report $? "status page is served from the page cache ($FIRST = $SECOND)"

MEMBER_LOGIN="$(login_as member@console.example paper-plane)"
echo "$MEMBER_LOGIN" | grep -qF '"role":"member"'
report $? "member login returns the member role"
CSRF="$(csrf_token "__Host-kamski_csrf")"
[ -n "$CSRF" ]
report $? "login issued a CSRF token cookie"
body_has '"id":"u-member"' /api/me -b "$JAR"
status_is 200 /account -b "$JAR"
status_is 302 /admin -b "$JAR"
status_is 403 /api/admin/stats -b "$JAR"
status_is 403 /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"console-status"}'

VIEWER_LOGIN="$(login_as viewer@console.example window-seat)"
echo "$VIEWER_LOGIN" | grep -qF '"role":"viewer"'
report $? "viewer login returns the viewer role"
CSRF="$(csrf_token "__Host-kamski_csrf")"
status_is 403 /api/profile -b "$JAR" -X POST -H "content-type: application/json" \
  -H "x-csrf-token: $CSRF" -d '{"name":"Robin C."}'
status_is 403 /api/audit -b "$JAR"

MEMBER_LOGIN="$(login_as member@console.example paper-plane)"
CSRF="$(csrf_token "__Host-kamski_csrf")"
body_has '"status":"paused"' /api/records/record-1/status -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"status":"paused"}'
body_has '"action":"record.status"' /api/audit -b "$JAR"

ADMIN_LOGIN="$(login_as admin@console.example harbor-light)"
echo "$ADMIN_LOGIN" | grep -qF '"role":"admin"'
report $? "admin login returns the admin role"
CSRF="$(csrf_token "__Host-kamski_csrf")"
body_has '"id":"u-admin"' /api/me -b "$JAR"
body_has "Admin dashboard" /admin -b "$JAR"
body_has "Observation hooks" /admin -b "$JAR"
body_has "Requests seen" /admin -b "$JAR"
body_has '"records":240' /api/admin/stats -b "$JAR"
status_is 403 /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -d '{"tag":"console-status"}'
body_has '"ok":true' /api/admin/cache/invalidate -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" \
  -d '{"tag":"console-status"}'
body_has '"action":"cache.invalidate"' /api/admin/audit -b "$JAR"
curl -s -b "$JAR" "$BASE/api/admin/audit/export" | grep -qF "actor_id,actor_role,action"
report $? "audit log exports as CSV"
body_has '"role":"member"' /api/admin/users/u-viewer/role -b "$JAR" -X POST \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"role":"member"}'
header_has 'etag: "record-9-v1"' /api/records/record-9
body_has '"version":2' /api/records/record-9 -b "$JAR" -X PUT \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H 'if-match: "record-9-v1"' \
  -d '{"owner":"Alex Morgan","status":"active","summary":"Release calendar for internal tools, revised.","title":"Release calendar"}'
status_is 412 /api/records/record-9 -b "$JAR" -X PATCH \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H 'if-match: "record-9-v1"' \
  -d '{"title":"Stale write"}'
status_is 428 /api/records/record-9 -b "$JAR" -X PATCH \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -d '{"title":"No tag"}'
body_has '"version":3' /api/records/record-9 -b "$JAR" -X PATCH \
  -H "content-type: application/json" -H "x-csrf-token: $CSRF" -H 'if-match: "record-9-v2"' \
  -d '{"status":"paused"}'
header_has 'etag: "record-9-v3"' /api/records/record-9 -b "$JAR" -X DELETE \
  -H "x-csrf-token: $CSRF" -H 'if-match: "record-9-v3"'
status_is 404 /api/records/record-9
body_has "Audit log" /admin -b "$JAR"
THIRD="$(status_generated_at)"
[ -n "$THIRD" ] && [ "$THIRD" != "$FIRST" ]
report $? "cache invalidation regenerates the status page ($FIRST -> $THIRD)"

restart_server
body_has '"id":"u-admin"' /api/me -b "$JAR"
status_is 200 /admin -b "$JAR"
AFTER_RESTART="$(status_generated_at)"
[ "$AFTER_RESTART" = "$THIRD" ]
report $? "page cache survives the restart without regenerating ($THIRD = $AFTER_RESTART)"

CSRF="$(csrf_token "__Host-kamski_csrf")"
status_is 200 /api/logout -b "$JAR" -c "$JAR" -X POST -H "x-csrf-token: $CSRF"
status_is 401 /api/me -b "$JAR"
status_is 404 /definitely-not-here
body_has "404" /definitely-not-here

OAUTH_JAR="$WORK/oauth-jar"
OAUTH_LOCATION="$(curl -s -c "$OAUTH_JAR" -D - -o /dev/null "$BASE/api/auth/oauth?returnTo=/admin" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p')"
case "$OAUTH_LOCATION" in
  *"/api/auth/mock/authorize?"*"code_challenge_method=S256"*)
    report 0 "oauth authorize redirects to the mock provider with PKCE"
    ;;
  *)
    report 1 "oauth authorize redirects to the mock provider with PKCE (got $OAUTH_LOCATION)"
    ;;
esac
MOCK_PATH="$(echo "$OAUTH_LOCATION" | sed 's|^http://[^/]*||')"
CALLBACK_LOCATION="$(curl -s -b "$OAUTH_JAR" -D - -o /dev/null "$BASE$MOCK_PATH" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p')"
CALLBACK_PATH="$(echo "$CALLBACK_LOCATION" | sed 's|^http://[^/]*||')"
case "$CALLBACK_PATH" in
  "/api/auth/oauth/callback?code="*)
    report 0 "mock provider redirects back with an authorization code"
    ;;
  *)
    report 1 "mock provider redirects back with an authorization code (got $CALLBACK_LOCATION)"
    ;;
esac
header_has "location: /admin" "$CALLBACK_PATH" -b "$OAUTH_JAR" -c "$OAUTH_JAR"
body_has '"id":"u-admin"' /api/me -b "$OAUTH_JAR"
body_has '"rpId":"localhost"' /api/auth/passkey/authenticate/options -X POST \
  -H "content-type: application/json" -d '{}'
body_has '"allowCredentials":[]' /api/auth/passkey/authenticate/options -X POST \
  -H "content-type: application/json" -d '{}'
