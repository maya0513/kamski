# Photo Desk

A kamski dogfooding application: a fictional photo submission desk. See
`../README.md` for the full matrix.

Signed-in contributors hand photos to the desk through a multipart form
(`POST /api/posts`): the photo file is validated for size (at most 4 MB)
and type (PNG or JPEG) with `v.file`, the edition size and featured flag
arrive as form strings and are coerced with `v.coerce`, and the caption,
edition size, and featured flag are optional. A batch form
(`POST /api/posts/batch`) takes up to four photos at once
(`v.array(v.file(...))`, each at most 2 MB and 6 MB in total, with the count declared as `v.array` length bounds) and
records them as one numbered batch; an unreadable photo rejects the whole
batch. Both forms are declaration-driven islands (`client.form`) that show
per-field errors from the endpoint's `ValidationError`. The desk reads
each accepted photo's PNG or JPEG header itself (`server/image-info.ts`),
records the dimensions and keeps the uploaded bytes, and serves a real
JPEG thumbnail transformed at request time with `transformImage` from
`@kamski-js/frontend/images` (`GET /api/thumbnail/[id]`, raw output
declared as JPEG or SVG); seed photos and the Workers variant answer with
the SVG thumbnail card, and seed photos additionally go through the
framework's build-time image variants (`images.widths` in
`kamski.config.ts`) and the `Image` component. The front page is an SSR
list of the photos on the desk, with a `visible` ledger island whose props
carry a `Date`, a `Set`, a `Map`, and a `BigInt`, a media-query pocket
note, and an `only` client clock; the batch form hydrates on `idle`.
Login, sessions, and CSRF guard the submission and logout endpoints. The
app declares `maxBodyBytes: 10_000_000` in `kamski.config.ts`, so the
generated server accepts bodies up to ten megabytes and the declared file
sizes fit inside that limit with room for the multipart framing.

This app declares `csp: false`, so its pages are served without a
`Content-Security-Policy` header (the smokes assert the absence); the
other apps keep the framework policy.

Storage combination: on Node, sessions live in SQLite
(`.data/sessions.db`) and there is no page cache (no `pageCacheStore`
declaration); on Cloudflare Workers, sessions live in the `DB` D1
binding (`cloudflare.d1Bindings: ["DB"]`, the only binding) through
the `server/sessions.workers.ts` variant. Posts themselves are in-memory seed data
plus whatever was submitted since the server started.

## Running it

```sh
pnpm install          # from the repository root
pnpm --filter @kamski-dogfooding/upload run build
pnpm --filter @kamski-dogfooding/upload run start          # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/upload run test           # Vitest, 100% coverage gate
pnpm --filter @kamski-dogfooding/upload run smoke          # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/upload run smoke:workerd  # workerd smoke against the generated Worker
```

Demo accounts (seeded in `server/data.ts` as PBKDF2 password hashes):
`editor@photodesk.example` / `darkroom` (editor) and
`contributor@photodesk.example` / `aperture` (member). Those passwords are
the development defaults, and the development session secret is declared in
`server/secrets.ts`. A production run sets `SESSION_SECRET`,
`DEMO_EDITOR_PASSWORD`, and `DEMO_MEMBER_PASSWORD` in the environment (Worker
secrets on Cloudflare, `NODE_ENV=production` plus the variables on Node), and
a missing variable fails with an error naming it. Login attempts are rate
limited per email address: five failures open a fifteen-minute window that
answers `429` with `Retry-After`, a successful login clears the window, and
the declared in-memory store counts per Workers isolate. See `../README.md` for the
shared description.
