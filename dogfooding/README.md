# kamski dogfooding apps

Six small, fictional applications built on the kamski framework in this
repository. Each one is a separate workspace project that exercises a
different slice of the framework the way an outside user would, so the
framework's features are covered in combination, not only in the packages'
own fixtures.

## The apps

| App         | Domain            | Framework features                                                                 | Sessions / page cache                                        |
| ----------- | ----------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `articles/` | Field Notes       | SSG, Markdown pages, RSS feed, sitemap, image optimization, layout, custom 404/500, client navigation. No endpoints and no server file: the frontend-only shape | none                                                         |
| `catalog/`  | Product Catalog   | Dynamic SSG routes with `getStaticPaths` through ctx, `load`, query validation (array / union / coerce), `input.params`, typed client island, images | none                                                         |
| `shop/`     | Corner Shop       | SSR `load`, cart island with `sharedState`, typed client, `client.form` checkout with per-field errors, session/CSRF, orders, page cache with tag invalidation | SQLite session + SQLite page cache on Node, KV variants on Workers |
| `live/`     | Live Board        | Typed SSE (`sse(...)` + generated client `subscribe`), streaming SSR with `AsyncBoundary`, hydration triggers (idle / visible / media), CSP nonce | in-memory session, no variants: the plain shape on Workers too |
| `upload/`   | Photo Desk        | Multipart bodies, `v.file` size/type validation, `v.coerce` fields, form controls with per-field errors, session/CSRF | SQLite session on Node, KV session variant on Workers, no page cache |
| `admin/`    | Admin Console     | Endpoint declarations with three auth layers (public / session / admin requirement), OpenAPI generation, pagination, page cache + tag invalidation, observation hooks, `requireSession` page guard | SQLite session + SQLite page cache on Node, D1 variants on Workers |

The Cloudflare output shapes are covered across the set: no bindings
(`articles`, `catalog`, `live`), one KV binding (`upload`), two KV bindings
(`shop`), and one D1 binding shared by both stores (`admin`).

## Running

From the repository root:

```sh
pnpm install
pnpm --filter @kamski-dogfooding/shop run build
pnpm --filter @kamski-dogfooding/shop run start        # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/shop run test         # tests, 100% coverage gate
pnpm --filter @kamski-dogfooding/shop run smoke        # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/shop run smoke:workerd
pnpm --filter @kamski-dogfooding/shop run smoke:celld
```

Swap `shop` for any app name. Demo accounts, where an app has login, are in
that app's README and on its login page. All domains, people, and data are
invented. Product and order state is in-memory except where a store above
says otherwise.

## Tests and smokes

Each app carries its own Vitest suite with the repository's standard gate:
**100% statements, branches, functions, and lines** over the app code,
enforced by the thresholds in the app's `vite.config.ts`. Workers variant
files (`*.workers.ts`) are excluded from coverage and are verified by the
variant type assertions, the workerd smoke, and the celld smoke instead.

The per-app config files that are meant to be identical across the six apps (`tsconfig.json`, `vite.config.ts`, `.gitignore`, and `package.json` apart from the name and smoke ports) are checked for drift by `tools/check-app-config.ts`, which CI runs in the dogfooding job. The same check keeps every `test/dom-helpers.ts` export that more than one app defines identical across those apps, so the copies cannot drift apart silently.

Real-browser behavior that the suites above cannot observe — island
hydration, client navigation, shared state between islands, cookie
attributes in the browser store, cross-origin CSRF refusal, SSE updates,
streaming fallback replacement, hydration triggers, CSP enforcement, and
multipart file submission — is covered by the Playwright suite in
`browser-tests/`, which CI runs as its own job against the built apps. See
`browser-tests/README.md` for how to run it locally.

The smoke harness is shared in `tools/` and parameterized per app:

- `tools/smoke-http.sh` boots the app with `kamski start` and sources the
  app's `smoke/http-checks.sh`.
- `tools/smoke-workerd.sh` bundles the generated Cloudflare Worker, boots it
  on a real workerd process with no `nodejs_compat`, and sources
  `smoke/workerd-checks.sh`. The ASSETS binding is served from `dist`
  through a small proxy that answers 404 for directory listings, matching
  the real assets binding closely enough for clean URLs. KV bindings are
  served from a local disk bucket, and D1 bindings from workerd's bundled
  `/workerd/d1.js` database worker over a SQLite-backed Durable Object on a
  local disk, so both survive the smoke's workerd restart.
- `tools/smoke-celld.sh` boots the generated Worker on
  [celld](https://github.com/denoland/celld), a self-hosted
  Workers/Durable Objects runtime, and sources `smoke/celld-checks.sh`
  when present.

## celld

celld is declared in the repository `mise.toml`
(`"github:denoland/celld" = "0.6.3"`); run `mise install` in the repository
root to provide it. The smoke resolves the binary through mise, so no
global installation is involved.

celld deploys from a wrangler-style config, while kamski generates
`cloudflare.config.ts` plus `wrangler.config.ts` for cf. That format gap is
bridged on the smoke side only: `tools/celld-config.ts` reads the
generated `cloudflare.config.ts` (compatibility date and KV/D1 bindings) and
writes a temporary `wrangler.celld.jsonc` in the app directory pointing at
the generated Worker entry and `dist` assets. The framework's generated
output is not changed for celld. The temporary config and celld's local
state (`.celld/`) are removed when the smoke finishes.

Verified on celld 0.6.3: the frontend-only app with no bindings
(`articles`), the KV app (`shop`), and the D1 app (`admin`), including login
sessions and page cache surviving a celld restart on the same local state. CI runs the celld smoke
for those three representative apps, providing celld through mise.
