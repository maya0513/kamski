status_is 200 /
body_has "Live Board" /
body_has "Loading the crew roster" /
body_has "Crew on site" /
body_has "Site conditions" /
body_has "The legacy feed is unavailable" /
status_is 404 /no-such-page
status_is 500 /crash
body_has "500 — the board fell over" /crash
HEADERS="$(curl -s --max-time 15 -D - -o "$WORK/page.html" "$BASE/")"
NONCE="$(printf '%s' "$HEADERS" | grep -i "^content-security-policy:" | sed -E "s/.*'nonce-([^']+)'.*/\1/" | tr -d '\r')"
[ -n "$NONCE" ]
report $? "board page is served with a nonce content security policy"
grep -qF "<script nonce=\"$NONCE\">globalThis.__kamskiAsync=" "$WORK/page.html"
report $? "streaming swap script carries the CSP nonce"
grep -qF "nonce=\"$NONCE\"" "$WORK/page.html"
report $? "CSP nonce in the header matches a script nonce in the page"
printf '%s' "$HEADERS" | grep -qi "^content-security-policy:.*object-src 'none'"
report $? "board page CSP carries the framework default directives"
HEADERS2="$(curl -s --max-time 15 -D - -o /dev/null "$BASE/")"
NONCE2="$(printf '%s' "$HEADERS2" | grep -i "^content-security-policy:" | sed -E "s/.*'nonce-([^']+)'.*/\1/" | tr -d '\r')"
[ -n "$NONCE2" ] && [ "$NONCE2" != "$NONCE" ]
report $? "a second request gets a fresh CSP nonce"
SSE_OUT="$(curl -sN --max-time 4 "$BASE/api/board/events" || true)"
printf '%s' "$SSE_OUT" | grep -q "event: update"
report $? "SSE stream emits update events"
printf '%s' "$SSE_OUT" | grep -q "event: status"
report $? "SSE stream emits status events"
[ "$(printf '%s' "$SSE_OUT" | grep -c "event: update")" -ge 2 ]
report $? "SSE stream emits more than one update event"
printf '%s' "$SSE_OUT" | grep -q '"openTasks":14'
report $? "SSE status event carries the open task count"
curl -s --max-time 15 -c "$JAR" -X POST "$BASE/api/display-name" -H "content-type: application/json" -d '{"displayName":"Rin"}' >"$WORK/display-name.json"
grep -qF '"displayName":"Rin"' "$WORK/display-name.json"
report $? "display name endpoint saves the name on workerd"
grep -q "live_board_session" "$JAR"
report $? "memory session cookie is issued on workerd"
curl -s --max-time 15 -b "$JAR" "$BASE/" | grep -qF "Welcome back, Rin."
report $? "memory session display name is read back on workerd"
