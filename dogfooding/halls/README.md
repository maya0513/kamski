# Community Halls

A fictional community hall booking desk. The home and guide pages render at build time, the status page renders on the server with a page cache, and the booking desk under `/app` renders in the browser with SPA routing. Data reaches the browser-rendered pages through the generated client.

Sign in as `mina@halls.example` / `willow-branch` or `ren@halls.example` / `cedar-bench` to book a hall and manage bookings. The site speaks English and Japanese, and the guide pages come from a localized content collection.

Run `pnpm build`, then `pnpm start`. The test suite runs with `pnpm test`.
