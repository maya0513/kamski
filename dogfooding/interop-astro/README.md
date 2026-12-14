# interop-astro

A small Astro application (server output, Node standalone adapter) hosting
`@kamski-js/backend` endpoint declarations under `/api/*`. Astro owns the
page at `/`; the catch-all endpoint route `src/pages/api/[...path].ts` hands
every `/api/*` request to the kamski dispatcher and falls through to a host
404 when the dispatcher reports no match. The page and the API share one
in-memory context, so a hike created through the API appears on the page.

The hikes API lists and reads hikes publicly and creates hikes behind an
`x-api-key` requirement (development key `trail-log-dev-key`).

Endpoint declarations live one per file in `src/lib/endpoints/`. The
`kamski-routes` command from `@kamski-js/backend` collects them into
`src/lib/routes.generated.ts`, exporting `endpoints` and `routes`; every
script regenerates the module first, and the generated file is gitignored.
Adding an endpoint is adding a file.

```sh
pnpm --filter @kamski-dogfooding/interop-astro run generate # kamski-routes src/lib/endpoints src/lib/routes.generated.ts
pnpm --filter @kamski-dogfooding/interop-astro run dev    # http://127.0.0.1:8912
pnpm --filter @kamski-dogfooding/interop-astro run build
pnpm --filter @kamski-dogfooding/interop-astro run test   # 100% coverage gate over src/lib
pnpm --filter @kamski-dogfooding/interop-astro run smoke
```

Coverage covers `src/lib` (the endpoint declarations, dispatcher glue, and
domain). The Astro page and the catch-all route file are host-framework glue
outside the coverage include; the build, `astro check`, and the smoke cover
them.
