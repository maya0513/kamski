# Corner Shop


A kamski dogfooding application: a fictional neighborhood general store.
See `../README.md` for the full matrix.

## Running it

```sh
pnpm install          # from the repository root
pnpm --filter @kamski-dogfooding/shop run build
pnpm --filter @kamski-dogfooding/shop run start   # http://127.0.0.1:8080
pnpm --filter @kamski-dogfooding/shop run test    # unit/integration tests, 100% coverage gate
pnpm --filter @kamski-dogfooding/shop run smoke   # HTTP smoke against kamski start
pnpm --filter @kamski-dogfooding/shop run smoke:workerd
pnpm --filter @kamski-dogfooding/shop run smoke:celld
```

Demo accounts (seeded in `data.ts` as PBKDF2 password hashes):
`mina@corner-shop.example` / `awning` (administrator) and
`ren@corner-shop.example` / `basket` (member). Those passwords are the
development defaults, and the development session secret is declared in
`secrets.ts`. A production run sets `SESSION_SECRET`,
`DEMO_ADMIN_PASSWORD`, and `DEMO_MEMBER_PASSWORD` in the environment (Worker
secrets on Cloudflare, `NODE_ENV=production` plus the variables on Node), and
a missing variable fails with an error naming it. Login attempts are rate
limited per email address: five failures open a fifteen-minute window that
answers `429` with `Retry-After`, a successful login clears the window, and
the in-memory limiter counts per Workers isolate. See `../README.md` for the
shared description.

## What it exercises

- SSR product pages (`routes/products/*`) with `load`, image optimization
  (`Image`), and cart islands backed by a signal plus `localStorage`,
  synchronized across islands by a custom event
  (`lib/cart-store.ts`, `islands/AddToCart.tsx`, `islands/CartWidget.tsx`).
- The generated typed client (`.kamski/client.ts`, via `lib/api.ts`) for the
  cart quote, checkout, login, and cache invalidation calls.
- Declaration-driven form controls (`client.form`) with per-field errors on
  the checkout form (`islands/Cart.tsx`, external `items` field) and the
  login form (`islands/LoginForm.tsx`).
- Sessions and CSRF: `sessionRequirement` / `csrfRequirement` guard the
  order, logout, and invalidation endpoints; a custom `adminRequirement`
  restricts cache invalidation to administrators (`auth.ts`).
- The account and admin pages guard their SSR `load` with `requireSession`.
- Page cache: `/notice` is cached with the `shop-notice` tag; its visitor
  counter only moves when an administrator invalidates the tag through
  `POST /api/admin/cache/invalidate`.

## Storage

- Node: sessions and the page cache share one SQLite database file,
  `.data/corner-shop.db` (`sessions.ts`, `page-cache-store.ts`), so both
  survive a server restart. Products, stock, and orders are in-memory and
  reset on restart.
- Workers: `sessions.workers.ts` stores sessions in the `DB` D1 binding
  and `page-cache-store.workers.ts` stores cached pages in the
  `PAGE_CACHE` KV binding, declared as `cloudflare.d1Bindings` and
  `cloudflare.kvBindings` in `kamski.config.ts`, so sessions and cached
  pages survive a workerd or celld restart on the same storage.
