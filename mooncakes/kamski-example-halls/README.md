# kamski-example-halls

The halls example (SPEC R-07): the vertical slice through the
whole MoonBit core. Public hall list and detail, login and logout
with session and CSRF cookies, booking creation under session plus
CSRF with declared `hall_not_found` and `slot_taken` errors, and
the caller's own booking list — served by the runtime App with
health, a static robots.txt, middleware, and a server page whose
title negotiates between English and Japanese.

Seed accounts for the example and its tests:
`ren@example.com` / `correct horse` and
`sora@example.com` / `another password`. The session secret is
supplied by the caller to `halls_app` and is never defaulted;
password hashes are computed at build time. Bookings live in
memory for the life of the app value.
