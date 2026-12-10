# kamski frontend (packages/frontend)

kamski's frontend-side component, `@kamski-js/frontend`. It renders pages with JSX (Preact) components and ships JavaScript only for islands. Integrated with the backend's (`@kamski-js/backend`) endpoint declarations, it can be built and served as one app.

## Essentials

- Rendering has two modes per page, SSG / SSR. A page with a `load` must declare its `mode`; SSR pages and endpoints are carried by the runtime, and the adapters are Node (`./server`), Cloudflare Workers (`./cloudflare`), and Bun (`./bun`).
- Data has exactly one source: `load`, which runs only on the server. Page components stay synchronous pure functions.
- The API is unified on the backend's declarations (under `endpoints/` at the app root), and a typed client (`.kamski/client.ts`) is generated from the declarations.
- Cloudflare KV namespaces are declared explicitly with `cloudflare: { kvBindings: ["SESSIONS"] }` in `kamski.config.ts`; only then does the generated `cloudflare.config.ts` declare those bindings. The binding reaches app code through the worker env passed to `createCtx`.
- The public surface is split into `.` (user-facing) and the subpaths (`./client`, `./server`, `./cloudflare`, `./bun`, `./build`, `./dev`, `./testing`, `./vite`). The internal parts that generated code imports are separated into `./internal` and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/frontend
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
