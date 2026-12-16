# kamski dogfooding apps

Eight small, fictional applications built on the kamski framework in this
repository. Each one is a separate workspace project that exercises a
different slice of the framework the way an outside user would, so the
framework's features are covered in combination, not only in the packages'
own fixtures.

## The apps

| App         | Domain            | Framework features                                                                 | Sessions / page cache                                        |
| ----------- | ----------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `articles/` | Field Notes       | Static archive with pagination, tag and author pages in English and Japanese (i18n with ICU message dictionaries, localized content collections, language switcher, `hreflang` alternates), Server-rendered search with a page cache varying on query and `Accept-Language`, redirect, content collections (Markdown articles with tags, YAML author data, typed references), per-locale RSS feeds, sitemap, image optimization, layout, custom 404/500, swap navigation, frontend middleware, declared CSP directives, a Markdown page, a named layout slot, typed-route path builders. No endpoints and no server file: the frontend-only shape | in-memory page cache (no store declaration)                  |
| `catalog/`  | Product Catalog   | Products and a two-level category tree declared as JSON data collections with typed references, dynamic static product and category routes with `getStaticPaths` through ctx, `load`, query validation (array / union / coerce) with price-band filtering and sorting, `input.params`, typed client island, images, frontend middleware, declared CSP directives | none                                                         |
| `shop/` | Corner Shop | Server-rendered `load`, cart islands synchronized through `localStorage` and a custom event, typed client, `client.form` checkout with per-field errors, session/CSRF with secret rotation (`SESSION_SECRET_PREVIOUS`), coupons, order history/detail/cancellation, stock contention between racing checkouts, page cache with tag invalidation, Drizzle ORM over SQLite (`sqlite-proxy` on `node:sqlite` / D1) | SQLite session + SQLite page cache + Drizzle shop database on Node, D1 session + D1 shop database + KV page cache on Workers |
| `live/`     | Live Board        | Typed SSE (`sse(...)` + generated client `subscribe`) on the board and per channel, event ids / `retry` / `Last-Event-ID` resume / mid-stream drop and recovery, raw text snapshot, streaming server rendering with nested `AsyncBoundary` sections and error fallbacks, hydration triggers (load / idle / visible / media / only / none), serializer props (`Date` / `Set` / `Map` / `BigInt`), `client.form`, CSP nonce | in-memory session, no variants: the plain shape on Workers too |
| `upload/`   | Photo Desk        | Multipart bodies, large single uploads and multi-file batches (`v.array(v.file(...))`) with count/total limits, `v.file` size/type validation plus image-header dimension reading, raw SVG thumbnail cards, build-time image variants, `v.coerce` fields, form controls with per-field errors, hydration triggers (load / idle / visible / media / only), serializer props, `csp: false`, declared `maxBodyBytes`, session/CSRF | SQLite session on Node, D1 session variant on Workers, no page cache |
| `admin/` | Admin Console | Endpoint declarations with a role hierarchy (viewer < member < admin) composed from requirements, audit log with raw CSV export, OpenAPI generation, pagination and search over 240 records, page cache + tag invalidation, observation hooks, `requireSession` page guard, `SameSite=Strict` + `__Host-` session cookies | SQLite session + SQLite page cache on Node, D1 variants on Workers |
| `library/` | Maple Street Library | Content collections with typed references in every direction (book → author, book → subcategory → parent category, book → series → author) resolved in `server/data.ts`, Static author/category pages, server-rendered book list/detail with live availability, endpoint declarations for circulation (borrow / reserve / return / renew / cancel / mark lost) with due-date arithmetic, overdue fines, reservation queue promotion and hold expiry, role hierarchy (member < librarian), page cache with mutation-driven tag invalidation, OpenAPI, frontend middleware, declared CSP | in-memory session, SQLite page cache on Node, KV page cache on Workers |
| `halls/` | Community Halls | Static home and localized content-collection guides, a server-rendered status page with a page cache invalidated by booking mutations, and a browser-rendered booking desk with SPA routing (hall list/detail, booking list/detail, login) fetching through the generated client, dictionary page-state texts for the standard loading/error/not-found states, generated login and booking forms, sign-in return paths and expired-session sign-in links, an `Image` photo on the hall detail page, sitemap opt-ins for the status page and hall pages, i18n in English and Japanese, declared CSP, OpenAPI | in-memory session, in-memory page cache |

## Interop apps

Four more small applications sit beside the eight, in a separate category:
each one combines kamski with another tool, so the host tool owns part of the
shape that the eight apps keep identical. They are workspace projects under
`dogfooding/` like the eight, but they do not take part in the shared-config
check (`tools/check-app-config.ts` only verifies that each interop app
carries the standard script names), and CI runs them in their own loop
without the workerd and celld smokes, since the host tool owns the runtime.

| App | Combination | Shape |
| --- | --- | --- |
| `interop-hono/` | Hono hosting `@kamski-js/backend` | Hono owns `/` and `/host/health`; a catch-all `/api/*` route hands requests to the kamski dispatcher and falls through to the host 404 on no match. Notes API with an API-key requirement; served through the core Node adapter. Endpoint declarations live one per file in `src/endpoints/`, and `kamski-routes` generates `src/routes.generated.ts` in every script |
| `interop-astro/` | Astro hosting `@kamski-js/backend` | Astro server output with the Node standalone adapter; the catch-all endpoint route `src/pages/api/[...path].ts` hands `/api/*` to the dispatcher. The page and the API share one in-memory context. Endpoint declarations live one per file in `src/lib/endpoints/`, and `kamski-routes` generates `src/lib/routes.generated.ts` in every script |
| `interop-tailwind/` | Tailwind CSS in a kamski app | The Tailwind CLI generates `public/style.css` from `styles/input.css` before `kamski build` copies it to the output; `requiredAssets: ["style.css"]` guards the build against a missing or empty stylesheet, and the dev script runs the Tailwind watcher beside `kamski dev` |
| `interop-openapi/` | Generated OpenAPI through `openapi-typescript` | Endpoint declarations live one per file in `src/endpoints/`, `kamski-routes` generates `src/routes.generated.ts`, and `generateOpenApi` output over that table is fed to the external type generator; exact type-equality assertions pin the generated types against `EndpointCallInput` / `EndpointCallOutput` of the declarations |

Each interop app keeps the 100% coverage gate over its own code.
`interop-astro` scopes coverage to `src/lib`: the Astro page and the
catch-all route file are host glue outside the include, covered by the
build, `astro check`, and the smoke instead. Entry-point glue files
(`src/bin.ts`, `src/generate-bin.ts`) are excluded the same way and covered
by the smokes.

The Cloudflare output shapes are covered across the set: no bindings
(`articles`, `catalog`, `live`), one D1 binding (`upload`), one D1 binding
and one KV binding (`shop`), one D1 binding shared by both stores
(`admin`), and one KV binding with no D1 (`library`).

## Feature coverage inventory

The final inventory of framework features against this set (the eight
apps, the four interop apps, and `browser-tests/`). "Where" names the
app that exercises the feature as a user would; verification is that
app's unit/integration suite (100% coverage gate), its HTTP, workerd,
and celld smokes where listed, and the Playwright suite for behavior
only a real browser can observe. A feature exercised in one app is not
repeated in every app; the contrasts (for example `csp: false` beside
declared directives, or no `openapi` config in `live`/`upload`) are
deliberate.

| Feature | Where it is exercised |
| --- | --- |
| CSP custom directives | `articles` (`frame-ancestors`, `img-src`), `catalog` (`img-src` with `blob:`, `worker-src`, value-less `block-all-mixed-content`), `library` (`frame-ancestors`); nonce scripts under the default policy in `live`, checked in the browser suite |
| `csp: false` | `upload` |
| `SameSite=Strict` and `__Host-` cookies | `admin` session and CSRF cookies, asserted in the browser cookie store and the smokes |
| `previousSecrets` (secret rotation) | `shop`, `admin`, `library` via `SESSION_SECRET_PREVIOUS`, with rotation tests; `live` and `upload` declare no previous secret |
| Raw output (non-SSE) | `admin` audit CSV export, `live` text snapshot, `upload` SVG thumbnail cards |
| Frontend `_middleware` | `articles`, `catalog`, `live`, `library` (legacy-path redirects and header stamping) |
| Page cache `varyQuery` / `varyHeaders` | `articles` search varies on both (`q`, `accept-language`); `library` book list varies on query |
| Streaming error boundaries | `live` nested `AsyncBoundary` sections with error fallbacks and recovery |
| `redirect` / `notFound` | Redirects in `articles` search and middleware, page guards in `shop`/`admin`/`library`; `notFound()` and custom `_404`/`_500` across the apps |
| Hooks | `admin` observation hooks (`onRequest` / `onResponse` / `onError`) in `kamski.server.ts`, surfaced on the dashboard |
| Requirement composition | Role requirements depending on the session requirement and CSRF depending on the session in `shop`, `admin`, `library`, `upload`; API-key requirement in `interop-hono` |
| Authentication skeleton | `defineLoginEndpoint` and `defineLogoutEndpoint` in `shop`, `admin`, `library`, `upload`, `halls`; `defineRoleRequirement` in `shop`, `admin`, `library`; `useSignInForm` login islands in `shop`, `admin`, `library`, `upload` and the generated login form in `halls`; password verification and user records stay in each app, and the login rate limit is declared on the login endpoint |
| Typed client `subscribe` / `form` | `subscribe` for typed SSE in `live`; `client.form` login, checkout, display-name, booking, and upload forms in `shop`, `admin`, `library`, `live`, `upload`, `halls`, with the standard double-submit prevention and error ARIA wiring |
| Hydration triggers | `load`, `idle`, `visible`, `media`, and `only` islands in `live` and `upload`, plus a `none` island in `live` with its client asset absent from the build output; `visible`/`media` timing and `only` content checked in the browser suite |
| User `_headers` rules | `articles` declares `Cache-Control` rules for its stylesheet and generated images in `public/_headers`, checked on the Node, workerd, and celld smokes |
| Swap navigation | Enabled in `articles`, `catalog`, `shop`, `upload`, `admin`, `library`; no-reload navigation asserted in the browser suite for `articles` and `library` |
| Serializer props types | `Date`, `Set`, `Map`, and `BigInt` island props in `live` and `upload` |
| Workers variants | `server/*.workers.ts` session, page-cache, and shop-database variants in `shop`, `admin`, `upload`, `library`; `articles`, `catalog`, `live` run the plain shape with no variant files |
| Server-only modules | `server/` data, session, secret, and password modules in `shop`, `admin`, `library`, `upload`, `halls`, `live`, and `interop-tailwind`, rejected from the browser bundle by the client-boundary check |
| celld | Smoke for the four binding shapes: `articles` (none), `shop` (D1+KV), `admin` (D1), `library` (KV only); the other apps share those shapes and are covered by the workerd smoke instead |
| Browser tests | Playwright suite over all eight apps: hydration, swap navigation, cart sync, form errors, cookie attributes, cross-origin CSRF, SSE, streaming fallback, CSP, multipart, the `library` sign-in/borrow island flow, and the `halls` SPA routing flow |
| Content collections references | `articles` article → author; `catalog` product → subcategory → parent; `library` book → author, book → subcategory → parent, book → series → author |
| OpenAPI | Generated document and docs page in `catalog`, `shop`, `admin`, `library`; external type generation pinned against the declarations in `interop-openapi` |
| Images | `Image` component and build-time variants in `articles`, `catalog`, `shop`, `upload` (custom widths/quality in `upload`), and inside a browser-rendered page in `halls` through the generated manifest |
| Sitemap | Generated from the `site` config with every locale version and its `hreflang` alternates (asserted in the `articles` smokes, including the Markdown page below); server and browser-rendered pages opt in with `sitemap` declarations in `halls`, including concrete paths for the dynamic hall detail page |
| RSS | `articles` feeds at `/articles.xml` and `/ja/articles.xml`, one per locale |
| Share images | `articles` article pages declare `ogImage: true` in both locales and the app declares Zen Kaku Gothic New font files in `ogImage.fonts`, so the build writes a PNG per article under `/og/` and `/og/ja/` (asserted in the `articles` smokes) |
| Typed routes | `articles` path builders in `data.ts` typed with `RouteParams<...>` from the generated `@kamski-js/frontend/routes` types and localized through `localizedPath`, so a renamed dynamic route fails typecheck; `halls` threads `RouteParams<...>` through its client and server `load` contexts, so `params.id` and `params.slug` are plain strings |
| Internationalization | `articles` in English (short URLs) and Japanese (`/ja/` prefix): ICU dictionaries in `messages/`, localized articles and authors under the same ids, language switcher, per-locale 404, search, feeds, and sitemap alternates; the other option combinations (prefixed default locale, fallback translation and content) are fixed in the framework test fixtures; `halls` renders validation messages from `validation.<code>` dictionary entries and the standard SPA page states from `page.<name>` dictionary entries in the page locale, with the English standard texts as the fallback |
| Layouts / slots | `_layout` in every app; named slot in `articles` (home page fills `<Slot name="aside">`, the layout renders the aside only when filled); the `halls` SPA pages use the framework standard page states with dictionary texts |
| Markdown pages | `articles` `routes/about.md` beside the component pages and the Markdown content collection |
| Islands | Every app except the frontend-only `articles`; typed-client islands in `catalog`, `shop`, `live`, `upload`, `admin`, `library`, and `interop-tailwind` |
| Page cache tag invalidation | `shop`, `admin`, `library` mutation-driven and manual invalidation, checked across restarts in the smokes |
| Sliding expiration with cap | `shop` sessions (`slidingExpiration` with `maxLifetimeSeconds`); the other session apps declare `slidingExpiration: undefined` explicitly |
| CSRF | Session/CSRF requirements in `shop`, `live`, `upload`, `admin`, `library`; the declared CSRF cookie name reaches the generated client (the `__Host-` name in `admin`); cross-origin form refusal in the browser suite |
| Multipart | `upload` single and batch file posts with `v.file` validation, submitted for real in the browser suite |
| SSE typed | `live` board and per-channel `sse(...)` streams with ids, `retry`, `Last-Event-ID` resume, and drop recovery |
| Streaming SSR | `live` streamed sections replacing their fallbacks, asserted in the browser suite |
| Session stores (memory / SQLite / D1) | Memory in `live` and `library`; SQLite on Node and D1 on Workers in `shop`, `admin`, `upload` |
| Page cache stores (memory / SQLite / KV / D1) | Default in-memory store in `articles`; SQLite on Node in `shop`, `admin`, `library`; KV on Workers in `shop` and `library`; D1 on Workers in `admin` |

Nothing on this list is left unexercised. The deliberate non-goals are
per-app, not per-feature: the interop apps run no workerd or celld
smoke because the host tool owns their runtime, and celld runs on the
four representative binding shapes rather than all eight apps.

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
invented. Product catalogs are seed data; shop stock, coupons, and orders persist
in its SQLite/D1 database, and admin records, roles, and the audit log
are in-memory per process or isolate, as are library loans and
reservations (seeded relative to the current date).

## Secrets, demo passwords, and login rate limiting

`shop`, `upload`, `admin`, `library`, and `halls` have login; `live` has a session
and a display name. Those six apps read the session secret from the
`SESSION_SECRET` environment variable. The login apps other than `halls` also read each demo
account password from an environment variable: `DEMO_ADMIN_PASSWORD` and
`DEMO_MEMBER_PASSWORD` in `shop` and `admin`, `DEMO_VIEWER_PASSWORD` in
`admin`, `DEMO_EDITOR_PASSWORD` and `DEMO_MEMBER_PASSWORD` in `upload`,
and `DEMO_LIBRARIAN_PASSWORD` and `DEMO_MEMBER_PASSWORD` in `library`
(the two library member accounts share the member override). `shop`,
`admin`, and `library` also read
`SESSION_SECRET_PREVIOUS`: while it is set, session cookies and CSRF
tokens issued under that previous secret keep verifying, so a rotation
does not sign everyone out. The seed data in `server/data.ts` holds each
demo password as a PBKDF2-SHA256 hash (100,000 iterations, a per-password
salt, constant-time comparison at verification), and an environment override
is hashed the same way when it is verified.

Local development, the unit tests, the HTTP smoke, and the browser tests run
with explicit development defaults: each app declares its development session
secret in `server/secrets.ts`, and the development demo passwords are the published
ones in the app READMEs and login pages. A production run sets the variables
above: on Node that means `NODE_ENV=production` together with the variables,
and on Cloudflare Workers the variables arrive as Worker secrets through the
`env` that `createCtx` receives. A production run with a variable missing
fails with an error naming the variable: a Workers run fails when `createCtx`
binds the env, and a Node run fails at the first session or login use, since
`createCtx` also runs at build time and secret access stays behind lazy
values there. The workerd and celld smoke harness supplies its own
development values for these variables (see `tools/workerd-smoke.ts`), and
its checks log in with the smoke passwords from that harness.

Login attempts are rate limited per email address in `shop`, `upload`,
`admin`, and `library`: five
failed attempts open a fifteen-minute window in which further attempts for
that email answer `429` with a `Retry-After` header and a
`{"error":"rate_limited"}` body, and a successful login clears the window.
Each of these apps declares the limit on its login endpoint as
`rateLimit: { limit: 5, windowSeconds: 900, store }`, keyed by the
normalized email address, with the store created per app context as
`createMemoryRateLimitStore({ maxEntries: 1000 })`. The store keeps its
windows in memory, so on Cloudflare Workers each isolate counts
separately and a window resets when the isolate restarts. `halls`
declares its login endpoint without a rate limit.

## Deploying to Cloudflare Workers

`articles`, `shop`, `admin`, and `library` are deployed to Cloudflare
Workers (`articles.maya0513.workers.dev`, `shop.maya0513.workers.dev`,
`admin.maya0513.workers.dev`, and `library.maya0513.workers.dev`). A
redeploy builds the app, then runs cf from the generated Cloudflare
directory:

```sh
pnpm --filter @kamski-dogfooding/shop run build
cd dogfooding/shop/.kamski/internal/cloudflare
pnpm install   # first time in the generated directory only
pnpm exec cf deploy --secrets-file <secrets-file>
```

The secrets file holds one `NAME=value` line per Worker secret. `shop`
and `admin` each take `SESSION_SECRET`,
`DEMO_ADMIN_PASSWORD`, and `DEMO_MEMBER_PASSWORD` (admin also takes
`DEMO_VIEWER_PASSWORD` and the dedicated `STORE_ENCRYPTION_SECRET` its
stores encrypt under, and both accept an optional
`SESSION_SECRET_PREVIOUS` during a secret rotation); `library` takes
`SESSION_SECRET`, `DEMO_LIBRARIAN_PASSWORD`, and
`DEMO_MEMBER_PASSWORD` (plus the optional previous secret), and its
first deploy provisioned the `library-page-cache` KV namespace;
`articles` has no secrets and deploys with a plain `pnpm exec cf deploy`. Reusing the same
secrets file across redeploys keeps existing sessions valid, since the
session secret stays the same; writing a fresh secret into the file
rotates it; keeping the old value as `SESSION_SECRET_PREVIOUS` for one
deploy keeps existing sessions valid through the rotation. The generated directory keeps its
installed tooling and other placed files across rebuilds, so the install
step is a first-time step for each app.

## Tests and smokes

Each app carries its own Vitest suite with the repository's standard gate:
**100% statements, branches, functions, and lines** over the app code,
enforced by the thresholds in the app's `vite.config.ts`. Workers variant
files (`*.workers.ts`) are excluded from coverage and are verified by the
variant type assertions, the workerd smoke, and the celld smoke instead.

The app list itself is declared once in `apps.json` (names, browser-test
ports, and the celld subset), and CI, the browser tests, and the drift
check read it from there; the check also verifies that every dogfooding
directory is declared. The per-app config files that are meant to be identical across the eight apps (`tsconfig.json`, `vite.config.ts`, `.gitignore`, and `package.json` apart from the name and smoke ports) are checked for drift by `tools/check-app-config.ts`, which CI runs in the dogfooding job. The same check verifies that each interop app carries the standard `build` / `typecheck` / `test` / `smoke` scripts; the interop apps' own config files differ on purpose, since the host tool owns them. The same check keeps every `test/dom-helpers.ts` export that more than one app defines identical across those apps, so the copies cannot drift apart silently.

Real-browser behavior that the suites above cannot observe — island
hydration, swap navigation, cart synchronization between islands, cookie
attributes in the browser store, cross-origin CSRF refusal, SSE updates,
streaming fallback replacement, hydration triggers, CSP enforcement, and
multipart file submission, and the library sign-in and borrow flow — is covered by the Playwright suite in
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
  Workers/Durable Objects runtime, from the generated
  `.kamski/internal/cloudflare/wrangler.jsonc`, and sources `smoke/celld-checks.sh`
  when present.

## celld

celld is declared in the repository `mise.toml`
(`"github:denoland/celld" = "0.6.3"`); run `mise install` in the repository
root to provide it. The smoke resolves the binary through mise, so no
global installation is involved.

The build generates `.kamski/internal/cloudflare/wrangler.jsonc` from the same
declaration as `cloudflare.config.ts`, with the static assets copied to
`.kamski/internal/cloudflare/assets/`, so celld deploys and runs the generated
output as it stands. The smoke boots that generated configuration with
`celld dev`, supplying the smoke variables through a `.dev.vars` file
beside the configuration (`tools/celld-dev-vars.ts` writes it from the
shared smoke environment and reports the bindings the generated
configuration declares). The `.dev.vars` file and celld's local state
(`.kamski/internal/cloudflare/.celld/`) are removed when the smoke finishes, and a
`.dev.vars` that was already there is put back.

Verified on celld 0.6.3: the frontend-only app with no bindings
(`articles`), the D1 and KV app (`shop`), the D1 app (`admin`), and the
KV-only app (`library`), including login sessions and page cache surviving
a celld restart on the same local state where the stores persist (library
sessions and loans are in-memory and reset, while its KV page cache
survives). CI runs the celld smoke for those four representative apps,
providing celld through mise.
