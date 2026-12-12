# interop-hono

A small Hono application hosting `@kamski-js/backend` endpoint declarations
under `/api/*`. Hono owns the host page (`/`) and `/host/health`; a catch-all
route hands every `/api/*` request to the kamski dispatcher and falls through
to the host 404 when the dispatcher reports no match.

The notes API lists and reads notes publicly and creates notes behind an
`x-api-key` requirement. The server entry serves Hono's `fetch` handler
through the backend package's Node adapter (`@kamski-js/backend/node`), so no
separate Node adapter for Hono is needed.

```sh
pnpm --filter @kamski-dogfooding/interop-hono run dev    # http://127.0.0.1:8911
pnpm --filter @kamski-dogfooding/interop-hono run test   # 100% coverage gate
pnpm --filter @kamski-dogfooding/interop-hono run smoke
```

`PORT` and `API_KEY` override the listen port and the development API key
(`field-notes-dev-key`).
