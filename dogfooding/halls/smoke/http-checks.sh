status_is 200 /
body_has "Community Halls" /
body_has "Willow Hall" /
status_is 308 /ja/
status_is 200 /ja
body_has "近所のホール" /ja
status_is 200 /guide
body_has "Booking rules" /guide
status_is 200 /guide/booking-rules
body_has "first confirmed booking" /guide/booking-rules
status_is 200 /ja/guide/booking-rules
body_has "予約のルール" /ja/guide/booking-rules
status_is 404 /guide/no-such-guide
status_is 200 /status
body_has "Confirmed bookings" /status
header_has "frame-ancestors 'none'" /status
status_is 200 /app/halls
body_has "data-kamski-client-root" /app/halls
body_has "<title>Community Halls</title>" /app/halls
status_is 200 /app/halls/willow
body_has "data-kamski-client-root" /app/halls/willow
status_is 200 /ja/app/halls
body_has "data-kamski-client-root" /ja/app/halls
status_is 200 /app/bookings
body_has "data-kamski-client-root" /app/bookings
status_is 200 /login
body_has "data-kamski-client-root" /login
status_is 404 /app/unknown
body_has "404 — no such hall" /app/unknown
status_is 404 /no-such-page
body_has '"name":"Willow Hall"' /api/halls
status_is 404 /api/halls/teapot
body_has "hall_not_found" /api/halls/teapot
status_is 401 /api/bookings
status_is 200 /openapi.json
body_has "Community Halls API" /openapi.json
status_is 200 /style.css
status_is 200 /sitemap.xml
body_has 'class="guide-note guide-note-warning"' /guide/booking-rules
