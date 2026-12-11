# kamski frontend (packages/frontend)

kamski's frontend-side component, `@kamski-js/frontend`. It renders pages with JSX (Preact) components and ships JavaScript only for islands. Integrated with the backend's (`@kamski-js/backend`) endpoint declarations, it can be built and served as one app.

## Essentials

- Rendering has two modes per page, SSG / SSR. A page with a `load` must declare its `mode`; SSR pages and endpoints are carried by the runtime, and the adapters are Node (`./server`), Cloudflare Workers (`./cloudflare`), and Bun (`./bun`).
- Data has exactly one source: `load`, which runs only on the server. Page components stay synchronous pure functions.
- The API is unified on the backend's declarations (under `endpoints/` at the app root), and a typed client (`.kamski/client.ts`) is generated from the declarations.
- An SSR page may declare `cache = { ttlSeconds, tags? }`; successful renders are cached and can be invalidated by tag; requests carrying a `Cookie` or `Authorization` header never use or populate the cache, and neither do requests with a query string unless the declaration names the varying parameters (`cache = { ttlSeconds, tags?, varyQuery?: ["q"], varyHeaders?: ["accept-language"] }`); declared dimensions join the cache key, undeclared query parameters are ignored, and credential headers cannot be declared. A cached render must depend only on the pathname and the declared varying dimensions; personalization through any other request property must not be cached. Invalidate with `invalidatePageCache(tags)` from the generated `.kamski/page-cache.ts` (async). The storage behind it is a seam: export `pageCacheStore` from `kamski.server.ts`, either as a store (`get`/`set`/`invalidateTags`, all async) or as a factory `(env) => store` for bindings that only arrive with the worker env. Without a declaration the cache is in-memory. `./sqlite` provides a file-backed store on the runtime's built-in SQLite (Node and Bun, creating the parent directory as needed; it may share the database file with the backend session store), `createKvPageCacheStore` covers Workers KV, and `createD1PageCacheStore` covers D1 (it may share the database with the backend D1 session store, with the same table shape and per-table schema versioning as the SQLite store, migrated lazily on first use because a D1 binding only arrives with the worker env). Consistency is part of each store's contract: the memory, SQLite, and D1 stores are strongly consistent (a read observes earlier writes and tag invalidations), while Workers KV is eventually consistent, so a cached page or a tag invalidation may briefly not be visible elsewhere. In dev the declared store is resolved and used as in production, but its keys carry a per-build prefix, so each rebuild (and each dev restart) starts from an effectively empty cache and edits are never masked by a persisted page; entries from earlier builds stay in the store until their ttlSeconds expires.
- Cloudflare KV namespaces and D1 databases are declared explicitly with `cloudflare: { kvBindings: ["SESSIONS"], d1Bindings: ["DB"] }` in `kamski.config.ts`; only then does the generated `cloudflare.config.ts` declare those bindings (`bindings.kv()` / `bindings.d1()`). A name may not be declared as both, and `ASSETS` is reserved. The bindings reach app code through the worker env passed to `createCtx`.
- The `./testing` subpath carries the test-side helpers for `load`: `loadContext(ctx, { params, request })` builds a load input with empty params and a root request as defaults, and `loadProps` unwraps a load result to its props, throwing on a redirect or not-found result.
- The public surface is split into `.` (user-facing) and the subpaths (`./client`, `./server`, `./cloudflare`, `./bun`, `./build`, `./dev`, `./sqlite`, `./testing`, `./vite`). The internal parts that generated code imports are separated into `./internal` and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/frontend
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
