# Saurus Institute — kamski dogfooding app

A fictional dinosaur research institute and park, built as a real application
on the kamski framework in this repository. It exists to exercise the
framework the way an outside user would: every feature area below maps to
framework capabilities that the packages' own fixtures only touch in
isolation.

The institute is invented. So are the dinosaurs' opinions.

## Running it

```sh
pnpm install          # from the repository root
pnpm --filter @kamski-dogfooding/saurus run build
pnpm --filter @kamski-dogfooding/saurus run start   # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/saurus run test    # unit/integration tests, 100% coverage gate
pnpm --filter @kamski-dogfooding/saurus run smoke   # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/saurus run smoke:workerd   # workerd smoke against the generated Worker
pnpm --filter @kamski-dogfooding/saurus run images  # regenerate the synthetic images
```

Demo accounts (seeded in `data.ts`): `ada@saurus.example` / `amber`
(administrator) and `kenji@saurus.example` / `fern` (member). All state is
in-memory; restarting the server resets orders, appraisals, stock, and
sessions.

## What exercises what

| Area                   | Pages and endpoints                                                                                               | Framework features                                                                                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field notes            | `routes/notes/*` (Markdown), `feeds/notes.ts`                                                                     | Markdown SSG pages, RSS feed generation, sitemap (via `site` config)                                                                                                                                                                         |
| Specimen catalog       | `routes/specimens/*`, `endpoints/specimens.ts`, `endpoints/specimen-detail.ts`, `endpoints/research-specimens.ts` | Dynamic SSG routes with `getStaticPaths`, `load`, image optimization (`Image`), query validation with arrays and `v.coerce`, declared `input.params`, pagination                                                                             |
| Shop                   | `routes/shop/*`, `routes/cart.tsx`, `endpoints/cart-quote.ts`, `endpoints/checkout.ts`, `endpoints/orders.ts`     | SSR pages with `load`, islands, the generated typed client (`.kamski/client.ts`), declaration-driven form controls with per-field errors, stock handling with direct error responses                                                         |
| Accounts               | `routes/login.tsx`, `routes/account.tsx`, `endpoints/login.ts`, `logout.ts`, `me.ts`, `profile.ts`                | Session manager (signed cookies), `sessionRequirement` / `csrfRequirement`, default-deny endpoint auth, SSR `load` reading the session and redirecting                                                                                       |
| Live dig               | `routes/live.tsx`, `endpoints/dig-events.ts`                                                                      | Streaming SSR with `AsyncBoundary`, SSE via declared typed events (`sse(...)` and the generated client's `subscribe`), island hydration triggers (`idle`, `visible`, media query)                                                            |
| Appraisal              | `routes/appraisal.tsx`, `endpoints/appraisals.ts`                                                                 | Multipart bodies, `v.file` size/type validation, `v.coerce` number/boolean fields, per-field error display through the generated client's form controls + `ValidationError`                                                                  |
| Research API and admin | `routes/research.tsx`, `routes/admin.tsx`, `routes/status.tsx`, `endpoints/admin-invalidate.ts`, `auth.ts`        | OpenAPI generation (`openapi` config, `/openapi.json`), a custom `requirement` for the admin role, SSR page cache with tags, tag invalidation imported from the generated `.kamski/page-cache.ts`, observation `hooks` in `kamski.server.ts` |
| Shell                  | `routes/_layout.tsx`, `routes/_middleware.ts`, `routes/_404.tsx`, `routes/_500.tsx`                               | Layouts, middleware (redirect + header), custom error pages, client-side navigation (`clientNavigation`)                                                                                                                                     |

## Tests and coverage

The app carries its own test suite (`test/`), run with the repository's
standard stack (Vitest via vite-plus, v8 coverage, happy-dom for island
tests). The gate is the same as the packages': **100% statements, branches,
functions, and lines** over the app code — pages, endpoints, islands,
`kamski.server.ts`, the seed data module, the auth requirement, the feed,
and the image tool including its CLI entry — enforced by the thresholds
in `vite.config.ts`.
Generated code (`.kamski/`) and the test files themselves are excluded.

Endpoint tests run the real endpoint declarations through the backend
dispatcher in-process; island tests stub `fetch` into the same dispatcher,
so islands, the generated client, and the endpoints are exercised together.
The HTTP smoke script (`tools/smoke.sh`) is a separate, coarser check
against a started server. A second smoke script (`tools/smoke-workerd.sh`)
bundles the generated Cloudflare Worker and boots it on a real workerd
process with no `nodejs_compat`, covering the runtime-only failures the
Node-side tests cannot see.

## Tech choices

Kept deliberately ordinary, and consistent with the repository:

- Tests: Vitest (via vite-plus, the repo's toolchain) with `@vitest/coverage-v8`; DOM tests in happy-dom — the same versions the packages use.
- Rendering in tests: `preact-render-to-string`, the same renderer the framework itself uses.
- Styling: one hand-written stylesheet (`public/style.css`). No CSS framework, no preprocessor — the app is a pre-design skeleton.
- Images: synthetic PNGs generated by a dependency-free Node script (`tools/generate-images.ts`, `node:zlib` only) so the framework's image variants build from local files. No external assets, no image libraries.
- No other runtime dependencies beyond the framework packages, Preact, and `@preact/signals`.

## Framework behavior this app relies on

- Endpoint path parameters must be declared in `input.params`; the
  framework rejects a declaration that does not match the path parameters,
  so this app declares them (for example in
  `endpoints/specimen-detail.ts`).
- The logout endpoint destroys the caller's session through the resolved
  session value's `destroy()`; the dispatcher attaches the clearing cookie
  to the response. Endpoint handlers never receive the `Request`, so
  session destruction is offered on the resolved value rather than through
  `destroySession(request)`.
- Every file under `islands/` is treated as an island and must
  default-export one; a file without a default export fails the build with
  a framework diagnostic naming the file. Shared island helpers live in
  `lib/`.
- The observation hooks receive the app `ctx`, so the hook counters and
  the response log live on `ctx` (`hookStats` / `responseLog`) and the
  admin page reads them from its `load`; there is no module-level
  observation state.
- The login endpoint returns a plain value wrapped in
  `withResponse(value, { setCookie })`, so the session cookie is attached
  to the validated 200 response without hand-building a `Response`.
- The dig events endpoint declares its stream as typed events,
  `output: sse({ discovery })`; the generated OpenAPI document records
  the declared events as a `oneOf` envelope schema under
  `text/event-stream`.
