status_is 200 /
body_has "Community Halls" /
body_has "Willow Hall" /
status_is 308 /ja/
status_is 200 /ja
status_is 200 /guide/booking-rules
body_has "first confirmed booking" /guide/booking-rules
status_is 200 /status
body_has "Confirmed bookings" /status
header_has "frame-ancestors 'none'" /status
status_is 200 /app/halls
body_has "data-kamski-client-root" /app/halls
status_is 200 /app/halls/willow
body_has "data-kamski-client-root" /app/halls/willow
status_is 200 /ja/app/bookings
body_has "data-kamski-client-root" /ja/app/bookings
status_is 404 /app/unknown
body_has "404 — no such hall" /app/unknown
body_has '"name":"Willow Hall"' /api/halls
status_is 401 /api/bookings
restart_runtime
status_is 200 /app/halls
body_has '"name":"Willow Hall"' /api/halls
body_has 'class="guide-note guide-note-warning"' /guide/booking-rules
