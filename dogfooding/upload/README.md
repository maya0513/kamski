# Photo Desk

A kamski dogfooding application: a fictional photo submission desk. See
`../README.md` for the full matrix.

Signed-in contributors hand photos to the desk through a multipart form
(`POST /api/posts`): the photo file is validated for size (at most 200 KB)
and type (PNG or JPEG) with `v.file`, the edition size and featured flag
arrive as form strings and are coerced with `v.coerce`, and the caption,
edition size, and featured flag are optional. The submission form is a
declaration-driven island (`client.form`) that shows per-field errors from
the endpoint's `ValidationError`. The front page is an SSR list of the
photos on the desk. Login, sessions, and CSRF guard the submission and
logout endpoints.

Storage combination: on Node, sessions live in SQLite
(`.data/sessions.db`) and there is no page cache (no `pageCacheStore`
declaration); on Cloudflare Workers, sessions live in the `SESSIONS` KV
binding (`cloudflare.kvBindings: ["SESSIONS"]`, the only binding) through
the `sessions.workers.ts` variant. Posts themselves are in-memory seed data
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

Demo accounts (seeded in `data.ts`): `editor@photodesk.example` /
`darkroom` (editor) and `contributor@photodesk.example` / `aperture`
(member). Everything is fictional, including the session secret.
