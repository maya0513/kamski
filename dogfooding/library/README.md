# Maple Street Library — kamski dogfooding app

A fictional branch library built as a real application on the kamski
framework in this repository. It exercises content collections with typed
references and endpoint declarations together: the catalog (books,
authors, categories, series) is declared as content, while circulation
(loans, reservations, due dates, overdue fines) is stateful endpoint
logic over that catalog. See `../README.md` for the full dogfooding
matrix.

## Running it

```sh
pnpm install          # from the repository root
pnpm --filter @kamski-dogfooding/library run build
pnpm --filter @kamski-dogfooding/library run start   # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/library run test    # unit/integration tests, 100% coverage gate
pnpm --filter @kamski-dogfooding/library run smoke   # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/library run smoke:workerd   # workerd smoke against the generated Worker
pnpm --filter @kamski-dogfooding/library run smoke:celld   # celld smoke against the generated Worker
```

Demo accounts (seeded in `data.server.ts` as PBKDF2 password hashes):
`librarian@library.example` / `quiet-stacks` (librarian), and
`mina@library.example` and `theo@library.example` / `reading-card`
(members; both member accounts share the `DEMO_MEMBER_PASSWORD`
override). Those passwords are the development defaults, and the
development session secret is declared in `secrets.server.ts`. A production run
sets `SESSION_SECRET`, `DEMO_LIBRARIAN_PASSWORD`, and
`DEMO_MEMBER_PASSWORD` in the environment (Worker secrets on
Cloudflare, `NODE_ENV=production` plus the variables on Node), and a
missing variable fails with an error naming it.
`SESSION_SECRET_PREVIOUS` keeps sessions issued under the previous
session secret valid during a rotation. Login attempts are rate limited
per email address: five failures open a fifteen-minute window that
answers `429` with `Retry-After`, a successful login clears the window,
and the in-memory limiter counts per Workers isolate. See
`../README.md` for the shared description.

## The domain

Eighteen books by six authors in a two-level category tree (fiction,
nonfiction, children), three of them in series. Circulation state is
seeded in memory relative to the current date, so the seed always
contains one overdue loan, one loan due tomorrow, one returned loan
with a fine, two waiting reservations, and one ready hold:

- Borrow for fourteen days, at most five active loans; renew twice for
  seven days each, unless the loan is overdue or another member is
  waiting for the book.
- Reserve a book only when no copy is on the shelf (at most three open
  reservations). Returning a copy promotes the head of the queue to a
  three-day ready hold; an expired hold is swept lazily on the next
  circulation read or write and promotes the next member.
- Overdue fines are ¥20 per day, capped at ¥1,000. A librarian can mark
  a loan lost (fine plus a ¥2,000 replacement fee; the copy stays out
  of circulation), return any member's loan at the desk, and read the
  desk overview of active and overdue loans and open reservations.

## What exercises what

| Area        | Pages and endpoints                                                                                                                                                                                                               | Framework features                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog     | `kamski.content.ts`, `content/`, `data.server.ts`, `routes/index.tsx`, `routes/authors/`, `routes/categories/`, `endpoints/books.ts`, `endpoints/book-detail.ts`, `endpoints/authors.ts`, `endpoints/categories.ts`               | Four JSON data collections with typed references in every direction the domain has: book → author, book → subcategory → parent category, book → series → author. References are resolved once in `data.server.ts` into flat book/author/category records with counts. SSG home, author, and category pages (`getStaticPaths` from the collections), SSR book list and detail with live availability, public endpoints with query validation (`q`, `category`, `author`, `available` coerce, `sort` union), OpenAPI generation |
| Circulation | `circulation.server.ts`, `endpoints/borrow.ts`, `reserve.ts`, `loan-return.ts`, `loan-renew.ts`, `loan-lost.ts`, `reservation-cancel.ts`, `my-loans.ts`, `my-reservations.ts`, `desk.ts`, `routes/account.tsx`, `routes/desk.tsx` | Endpoint declarations with a two-role hierarchy (member < librarian) composed from requirements, session/CSRF, date arithmetic and state transitions (waiting → ready → fulfilled/cancelled, active → overdue → returned/lost) as pure functions over a state object on `ctx`, per-member and desk views of the same loans, `requireSession` page guards with role redirect                                                                                                                                                   |
| Accounts    | `routes/login.tsx`, `endpoints/login.ts`, `logout.ts`, `me.ts`, `islands/LoginForm.tsx`                                                                                                                                           | Session manager (signed cookies, in-memory store), `sessionRequirement` / `csrfRequirement`, default-deny endpoint auth, login rate limiting, secret rotation                                                                                                                                                                                                                                                                                                                                                                 |
| Cache       | `routes/books/index.tsx`, `routes/books/[slug].tsx`, `endpoints/cache-invalidate.ts`, `islands/DeskActions.tsx`, `page-cache-store.server.ts`, `page-cache-store.server.workers.ts`                                               | SSR page cache with the shared `books` tag, a per-book `book:<slug>` tag returned from the detail page's `load` through `withCacheTags`, and `varyQuery` on the list; every successful circulation mutation invalidates both tags through the generated `.kamski/page-cache.ts`, and a librarian can invalidate it by hand. Credentialed requests bypass the cache, so members always see live availability                                                                                                                   |
| Shell       | `routes/_layout.tsx`, `routes/_404.tsx`, `routes/_500.tsx`, `routes/_middleware.ts`, `routes/api-docs.tsx`, `islands/BookActions.tsx`, `islands/LoanActions.tsx`, `islands/ReservationActions.tsx`                                | Layouts, custom error pages, client-side navigation, frontend middleware redirecting the legacy `/catalog` path, declared CSP (`frame-ancestors 'none'`), islands calling the generated typed client with path params                                                                                                                                                                                                                                                                                                         |

Every endpoint declares its authorization explicitly: public catalog
endpoints state `auth: "public"`, circulation mutations require the
session, CSRF, and the member requirement, and desk endpoints require
the librarian requirement. There is no implicit public default.

## Storage variants

Sessions live in memory on both targets (the plain shape, no Workers
variant file), matching the in-memory circulation state: a restart
signs everyone out and reseeds the loans. The page cache is the variant
pair:

| Store                                     | Node (`*.ts`)                   | Workers (`*.workers.ts`) |
| ----------------------------------------- | ------------------------------- | ------------------------ |
| Sessions (`sessions.server.ts`)           | in-memory                       | in-memory                |
| Page cache (`page-cache-store.server.ts`) | SQLite at `.data/page-cache.db` | KV binding `PAGE_CACHE`  |

`kamski.config.ts` declares `cloudflare.kvBindings: ["PAGE_CACHE"]`
and no D1 binding — the only KV-only shape in the dogfooding set. The
page cache therefore survives restarts that the sessions and loans do
not; the smoke scripts check exactly that, and the sixty-second TTL
bounds how stale a cached availability line can be after a restart.

## Tests and coverage

The app carries its own test suite (`test/`), run with the repository's
standard stack (Vitest via vite-plus, v8 coverage, happy-dom for island
and page tests). The gate is **100% statements, branches, functions,
and lines** over the app code, enforced by the thresholds in
`vite.config.ts`. Generated code (`.kamski/`), the Workers variant
(`*.workers.ts`, exercised by the workerd and celld smoke scripts
instead), and the test files themselves are excluded.

`createCtx` accepts an optional fixed "today" so circulation tests are
deterministic; production runs use the real date. Endpoint tests run
the real endpoint declarations through the backend dispatcher
in-process, island tests stub `fetch` into the same dispatcher, and
the cache test binds a memory page-cache store and verifies that
borrowing invalidates the `books` and `book:<slug>` tags while a failed borrow does not. The clock reaches circulation through `ctx.today()`, the context carrying the app's time source.
The smoke scripts under `smoke/` are coarser checks against a started
Node server, a real workerd process, and celld.

## Tech choices

Kept deliberately ordinary, and consistent with the repository: Vitest
via vite-plus with `@vitest/coverage-v8`, happy-dom for DOM tests,
`preact-render-to-string` for page rendering in tests, one hand-written
stylesheet (`public/style.css`), and no runtime dependencies beyond the
framework packages, Preact, and `@preact/signals`.
