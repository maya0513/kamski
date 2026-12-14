# Community Halls

A fictional community hall booking desk. The home and guide pages render at build time, the status page renders on the server with a page cache, and the booking desk under `/app` renders in the browser with SPA routing. Data reaches the browser-rendered pages through the generated client. The standard loading, error, and not-found states read their texts from the English and Japanese dictionaries, the login and booking forms are generated form bindings with the standard submission and error wiring, the hall detail page renders its photo through the `Image` component and the generated manifest, and the status page, the hall list, and the three hall detail paths opt into the sitemap. A deep link into the booking desk returns through sign-in to the original page, and an expired session offers sign-in again from the booking form.

Sign in as `mina@halls.example` / `willow-branch` or `ren@halls.example` / `cedar-bench` to book a hall and manage bookings. The site speaks English and Japanese, and the guide pages come from a localized content collection.

Run `pnpm build`, then `pnpm start`. The test suite runs with `pnpm test`.
