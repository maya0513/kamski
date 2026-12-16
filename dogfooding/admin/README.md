# Admin Console — kamski dogfooding app

A fictional operations console built as a real application on the kamski
framework in this repository. It exercises the management and API surface:
endpoint declarations with three authorization layers, OpenAPI generation,
pagination, a tagged SSR page cache, observation hooks, and session guards.
See `../README.md` for the full dogfooding matrix.

## Running it

```sh
pnpm install          # from the repository root
pnpm --filter @kamski-dogfooding/admin run build
pnpm --filter @kamski-dogfooding/admin run start   # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/admin run test    # unit/integration tests, 100% coverage gate
pnpm --filter @kamski-dogfooding/admin run smoke   # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/admin run smoke:workerd   # workerd smoke against the generated Worker
pnpm --filter @kamski-dogfooding/admin run smoke:celld   # celld smoke against the generated Worker
```

Demo accounts (seeded in `server/data.ts` as PBKDF2 password hashes):
`admin@console.example` / `harbor-light` (administrator),
`member@console.example` / `paper-plane` (member), and
`viewer@console.example` / `window-seat` (viewer). Those passwords are the
development defaults, and the development session secret is declared in
`server/secrets.ts`. A production run sets `SESSION_SECRET`,
`STORE_ENCRYPTION_SECRET`, `DEMO_ADMIN_PASSWORD`, and
`DEMO_MEMBER_PASSWORD` in the environment (Worker secrets on Cloudflare,
`NODE_ENV=production` plus the variables on Node), and a missing variable
fails with an error naming it. `DEMO_VIEWER_PASSWORD` overrides the viewer
password the same way, and `SESSION_SECRET_PREVIOUS` keeps sessions issued
under the previous session secret valid during a rotation. The session and
page-cache stores encrypt their stored values under the dedicated
`STORE_ENCRYPTION_SECRET`, separate from the session secret;
`STORE_ENCRYPTION_SECRET_PREVIOUS` keeps values written under the previous
encryption secret readable during a rotation. Login attempts are rate
limited per email address: five failures open a fifteen-minute window that
answers `429` with `Retry-After`, a successful login clears the window, and
the declared in-memory store counts per Workers isolate. See `../README.md` for the
shared description. Records and users are seeded in memory; sessions and the
page cache persist in the stores described below.

## What exercises what

| Area           | Pages and endpoints                                                                                                                                                                                                                | Framework features                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public API     | `routes/index.tsx`, `routes/records.tsx`, `routes/api-docs.tsx`, `endpoints/health.ts`, `endpoints/records.ts`, `endpoints/record-detail.ts`                                                                                       | `auth: "public"` declarations, query validation with `v.coerce`, declared `input.params`, pagination with a status filter and a `q` search over a 240-record catalog (the records page paginates the same catalog in SSR), OpenAPI generation (`openapi` config, `/openapi.json`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Accounts       | `routes/login.tsx`, `routes/account.tsx`, `endpoints/login.ts`, `logout.ts`, `me.ts`, `profile.ts`                                                                                                                                 | Session manager (signed cookies), `sessionRequirement` / `csrfRequirement`, default-deny endpoint auth, SSR `load` reading the session with `requireSession` and redirecting                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Administration | `routes/admin.tsx`, `routes/status.tsx`, `endpoints/admin-stats.ts`, `endpoints/admin-invalidate.ts`, `endpoints/user-role.ts`, `endpoints/admin-audit.ts`, `endpoints/admin-audit-export.ts`, `server/auth.ts`, `server/audit.ts` | A role hierarchy (viewer < member < admin) as composed `requirement`s layered on the session requirement: viewers read, members update profiles and record status and read their own audit entries (`/api/audit`), administrators read stats, change other users' roles (the session version declared on the session manager revalidates a live session against the new role on its next request), and read or export the full audit log (`/api/admin/audit`, raw CSV at `/api/admin/audit/export`). Login, logout, profile, record-status, role, cache-invalidation, and export events are recorded in an in-memory audit log on `ctx`. An admin session guard (anonymous visitors redirect to `/login`, members redirect to `/`), SSR page cache with tags, tag invalidation imported from the generated `#kamski/page-cache`, observation `hooks` in `kamski.server.ts` with statistics on `ctx` shown on the dashboard and at `/api/admin/stats`. Session and CSRF cookies use `SameSite=Strict` and the `__Host-` prefix |
| Shell          | `routes/_layout.tsx`, `routes/_404.tsx`, `routes/_500.tsx`, `islands/LoginForm.tsx`, `islands/AdminActions.tsx`                                                                                                                    | Layouts, custom error pages, swap navigation (`swapNavigation`), islands calling the generated typed client (`#kamski/client`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Every endpoint declares its authorization explicitly: public endpoints state
`auth: "public"`, account endpoints require the session (plus CSRF for
mutations), and administrator endpoints require the admin requirement. There
is no implicit public default.

## Storage variants

Sessions and the page cache are variant pairs, selected by the build target:

| Store                                     | Node (`*.ts`)                 | Workers (`*.workers.ts`) |
| ----------------------------------------- | ----------------------------- | ------------------------ |
| Sessions (`server/sessions.ts`)           | SQLite at `.data/sessions.db` | D1 binding `DB`          |
| Page cache (`server/page-cache-store.ts`) | SQLite at `.data/sessions.db` | D1 binding `DB`          |

`kamski.config.ts` declares `cloudflare.d1Bindings: ["DB"]`, and `createCtx`
receives the worker env so the Workers session variant can bind its D1
database; both Workers stores share that one database, as the Node variants
share one SQLite file. Because both stores persist, a session and a cached
status page survive a server restart on Node, a workerd restart on D1, and a
celld restart on D1; the smoke scripts check exactly that.

## Tests and coverage

The app carries its own test suite (`test/`), run with the repository's
standard stack (Vitest via vite-plus, v8 coverage, happy-dom for island and
page tests). The gate is **100% statements, branches, functions, and lines**
over the app code, enforced by the thresholds in `vite.config.ts`. Generated
code (`.kamski/`), the Workers variants (`*.workers.ts`, exercised by the
workerd and celld smoke scripts instead), and the test files themselves are
excluded.

Endpoint tests run the real endpoint declarations through the backend
dispatcher in-process, including all three authorization layers and the hook
statistics they produce; the cache test binds a memory page-cache store and
verifies tag invalidation through the admin endpoint. Island tests stub
`fetch` into the same dispatcher, so islands, the generated client, and the
endpoints are exercised together. The smoke scripts under `smoke/` are
coarser checks against a started Node server, a real workerd process, and
celld.

## Tech choices

Kept deliberately ordinary, and consistent with the repository: Vitest via
vite-plus with `@vitest/coverage-v8`, happy-dom for DOM tests,
`preact-render-to-string` for page rendering in tests, one hand-written
stylesheet (`public/style.css`), and no runtime dependencies beyond the
framework packages, Preact, and `@preact/signals`.
