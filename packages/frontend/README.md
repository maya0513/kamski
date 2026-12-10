# kamski frontend (packages/frontend)

kamski's frontend-side component, `@kamski-js/frontend`. It renders pages with JSX (Preact) components and ships JavaScript only for islands. Integrated with the backend's (`@kamski-js/backend`) endpoint declarations, it can be built and served as one app.

## Essentials

- Rendering has two modes per page, SSG / SSR. A page with a `load` must declare its `mode`; SSR pages and endpoints are carried by the runtime, and the adapters are Node (`./server`), Cloudflare Workers (`./cloudflare`), and Bun (`./bun`).
- Data has exactly one source: `load`, which runs only on the server. Page components stay synchronous pure functions.
- The API is unified on the backend's declarations (under `endpoints/` at the app root), and a typed client (`.kamski/client.ts`) is generated from the declarations.
- An SSR page may declare `cache = { ttl, tags? }`; successful renders are cached and can be invalidated by tag with `invalidatePageCache(tags)` from the generated `.kamski/page-cache.ts` (async). The storage behind it is a seam: export `pageCacheStore` from `kamski.server.ts`, either as a store (`get`/`set`/`invalidateTags`, all async) or as a factory `(env) => store` for bindings that only arrive with the worker env. Without a declaration the cache is in-memory. `./sqlite` provides a file-backed store on the runtime's built-in SQLite (Node and Bun; it may share the database file with the backend session store), and `createKvPageCacheStore` covers Workers KV. In dev the declared store is resolved and used as in production, but its keys carry a per-build prefix, so each rebuild (and each dev restart) starts from an effectively empty cache and edits are never masked by a persisted page; entries from earlier builds stay in the store until their ttl expires.
- Cloudflare KV namespaces are declared explicitly with `cloudflare: { kvBindings: ["SESSIONS"] }` in `kamski.config.ts`; only then does the generated `cloudflare.config.ts` declare those bindings. The binding reaches app code through the worker env passed to `createCtx`.
- The public surface is split into `.` (user-facing) and the subpaths (`./client`, `./server`, `./cloudflare`, `./bun`, `./build`, `./dev`, `./sqlite`, `./testing`, `./vite`). The internal parts that generated code imports are separated into `./internal` and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/frontend
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
