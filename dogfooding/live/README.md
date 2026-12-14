# Live Board

A kamski dogfooding application: a fictional work-site live board.

The display-name session reads its secret from the `SESSION_SECRET`
environment variable. Local development uses the development default declared
in `secrets.server.ts`. A production run sets `SESSION_SECRET` (a Worker secret on
Cloudflare, `NODE_ENV=production` plus the variable on Node), and a missing
variable fails with an error naming it. See `../README.md` for the shared
description. See
`../README.md` for the full matrix.

It exercises the real-time surface of the framework:

- A typed SSE endpoint (`endpoints/board-events.ts`, declared with
  `sse({ status, update })`) consumed by the `BoardFeed` island through the
  generated client's `subscribe`. Events carry sequence ids and a `retry`
  hint; the island dedupes by sequence, shows connection state from
  `onError`, and can reconnect manually with a `since` query, while a
  browser reconnect resumes from its `Last-Event-ID` header, which the
  endpoint declares as `input.headers` and reads validated. Both streams
  declare their error shape with `sse(events, { error })`, and the
  `ChannelFeed` island shows a stream error through `onStreamError`.
- Per-channel SSE streams (`endpoints/channel-events.ts`,
  `GET /api/channels/[channel]/events` for gate, safety, weather, and a
  legacy drill) consumed by the `ChannelFeed` island on `/channels`. A
  channel replays its messages after the resume point and then heartbeats.
  The legacy channel throws mid-stream on a fresh connection, so the
  browser's automatic reconnect resumes after the drop and the channel
  recovers without replaying it.
- A raw plain-text snapshot download (`GET /api/board/snapshot.txt`,
  `raw("text/plain; charset=utf-8")`).
- Streaming SSR (`routes/index.tsx` with `streaming = true` and nested
  `AsyncBoundary` sections: a boundary inside a resolved section, an error
  boundary inside that section, an error fallback that itself streams a
  backup section, and an island (`CompactPanel`) rendered inside a
  streamed section).
- A crash drill page (`routes/crash.tsx`) whose SSR `load` always throws,
  so the custom 500 page is exercised over HTTP in the smokes.
- Island hydration triggers: `idle` (`BoardFeed`), `visible`
  (`NoticePanel`), a media query (`CompactPanel`), `load`
  (`DisplayNameForm`, `ChannelFeed`), `only` (`ShiftSummary`, whose
  props carry a `Date`, a `Set`, a `Map`, and a `BigInt` through the island
  props serializer), and `none` (`StaticNote`, rendered on the server
  with no island payload entry and no client asset in the build output). The display-name form is declaration-driven
  (`client.form`) with per-field errors.
- The framework-generated CSP nonce on the streaming swap scripts, with
  the matching `Content-Security-Policy` header on the page response.
- A memory session with no variant files and no kv bindings: the plain
  `createSessionManager` plus `createMemorySessionStore` shape in
  `sessions.server.ts`, used by `POST /api/display-name` and read back by the board
  page. The same code runs on Node and on workerd.

## Running it

```sh
pnpm --filter @kamski-dogfooding/live run build
pnpm --filter @kamski-dogfooding/live run start
pnpm --filter @kamski-dogfooding/live run test
pnpm --filter @kamski-dogfooding/live run smoke
pnpm --filter @kamski-dogfooding/live run smoke:workerd
```
