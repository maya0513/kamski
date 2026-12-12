# Live Board


A kamski dogfooding application: a fictional work-site live board.

The display-name session reads its secret from the `SESSION_SECRET`
environment variable. Local development uses the development default declared
in `secrets.ts`. A production run sets `SESSION_SECRET` (a Worker secret on
Cloudflare, `NODE_ENV=production` plus the variable on Node), and a missing
variable fails with an error naming it. See `../README.md` for the shared
description. See
`../README.md` for the full matrix.

It exercises the real-time surface of the framework:

- A typed SSE endpoint (`endpoints/board-events.ts`, declared with
  `sse({ status, update })`) consumed by the `BoardFeed` island through the
  generated client's `subscribe`.
- Streaming SSR (`routes/index.tsx` with `streaming = true` and
  `AsyncBoundary` fallback and error fallback sections).
- A crash drill page (`routes/crash.tsx`) whose SSR `load` always throws,
  so the custom 500 page is exercised over HTTP in the smokes.
- Island hydration triggers: `idle` (`BoardFeed`), `visible`
  (`NoticePanel`), a media query (`CompactPanel`), and `load`
  (`DisplayNameForm`).
- The framework-generated CSP nonce on the streaming swap scripts, with
  the matching `Content-Security-Policy` header on the page response.
- A memory session with no variant files and no kv bindings: the plain
  `createSessionManager` plus `createMemorySessionStore` shape in
  `sessions.ts`, used by `POST /api/display-name` and read back by the board
  page. The same code runs on Node and on workerd.

## Running it

```sh
pnpm --filter @kamski-dogfooding/live run build
pnpm --filter @kamski-dogfooding/live run start
pnpm --filter @kamski-dogfooding/live run test
pnpm --filter @kamski-dogfooding/live run smoke
pnpm --filter @kamski-dogfooding/live run smoke:workerd
```
