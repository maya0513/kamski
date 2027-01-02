status_is 200 /
header_has "x-live-board: dogfooding" /
header_has "x-live-board: dogfooding" /style.css
body_has "Live Board" /
body_has "The printed roster hangs by the gatehouse door." /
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
SSE_HEADERS="$(curl -sN --max-time 3 -D - -o /dev/null "$BASE/api/board/events" || true)"
printf '%s' "$SSE_HEADERS" | grep -qi "^x-live-board-events: dogfooding"
report $? "SSE stream carries the declared response header"
printf '%s' "$SSE_HEADERS" | grep -qi "^set-cookie: live_board_events=connected"
report $? "SSE stream carries the supplied set-cookie"
ECHO_HEADERS="$(curl -s --max-time 3 -D - -o /dev/null -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" "$BASE/api/echo" || true)"
printf '%s' "$ECHO_HEADERS" | grep -q "101"
report $? "echo socket upgrade answers 101"
printf '%s' "$ECHO_HEADERS" | grep -qi "^x-live-echo: dogfooding"
report $? "echo socket upgrade carries the declared response header"
printf '%s' "$ECHO_HEADERS" | grep -qi "^set-cookie: live_echo=connected"
report $? "echo socket upgrade carries the supplied set-cookie"
curl -s --max-time 15 -c "$JAR" -X POST "$BASE/api/display-name" -H "content-type: application/json" -d '{"displayName":"Rin"}' >"$WORK/display-name.json"
grep -qF '"displayName":"Rin"' "$WORK/display-name.json"
report $? "display name endpoint saves the name on workerd"
grep -q "live_board_session" "$JAR"
report $? "memory session cookie is issued on workerd"
curl -s --max-time 15 -b "$JAR" "$BASE/" | grep -qF "Welcome back, Rin."
report $? "memory session display name is read back on workerd"

body_has "Three spotters are posted" /
body_has "The cook roster is unavailable" /
body_has "paper roster in the gatehouse" /
body_has "Pocket radio" /
body_has "Site channels" /channels
body_has "Shift summary" /channels
body_has "9007199254740993" /channels
body_has "Live Board snapshot" /api/board/snapshot.txt
body_has "North gate: 3 open tasks" /api/board/snapshot.txt
printf '%s' "$SSE_OUT" | grep -q "^id: 1"
report $? "SSE events carry ids"
printf '%s' "$SSE_OUT" | grep -q "^retry: 3000"
report $? "SSE stream declares a retry interval"
RESUMED="$(curl -sN --max-time 3 -H "Last-Event-ID: 5" "$BASE/api/board/events" || true)"
printf '%s' "$RESUMED" | head -n 4 | grep -q "^id: 6"
report $? "board stream resumes after Last-Event-ID"
CHANNEL_OUT="$(curl -sN --max-time 3 "$BASE/api/channels/gate/events" || true)"
printf '%s' "$CHANNEL_OUT" | grep -q "North gate opens"
report $? "gate channel replays its messages"
printf '%s' "$CHANNEL_OUT" | grep -q "event: heartbeat"
report $? "gate channel heartbeats after the replay"
LEGACY_OUT="$(curl -sN --max-time 3 -H "Last-Event-ID: 2" "$BASE/api/channels/legacy/events" || true)"
printf '%s' "$LEGACY_OUT" | grep -q "recovered after the drop"
report $? "legacy channel recovers when resumed after the drop"
printf '%s' "$LEGACY_OUT" | grep -q "about to drop"
[ $? -ne 0 ]
report $? "resumed legacy channel does not replay the drop warning"
status_is 400 /api/channels/radio/events
status_is 404 /assets/islands/StaticNote.js
status_is 200 /assets/islands/BoardFeed.js
status_is 303 /api/display-name -X POST -H "sec-fetch-mode: navigate" -H "sec-fetch-dest: document" -H "accept: text/html" -H "content-type: application/x-www-form-urlencoded" --data "displayName=Smoke+Spotter"
status_is 400 /api/display-name -X POST -H "sec-fetch-mode: navigate" -H "sec-fetch-dest: document" -H "accept: text/html" -H "content-type: application/x-www-form-urlencoded" --data "displayName="
