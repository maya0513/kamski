# examples/basic

kamski's integrated app example. In one app, one config, and one server, it handles static pages, dynamic pages with async `load`, declaration-style backend endpoints, and islands.

- The home page (`routes/index.tsx`) is a static page whose `load` prepares the site name from `ctx` at build time. There are two islands (`Counter`: an example of `Date` and `Map` in props being serialized across the boundary; `HealthCheck`: an example of fetching `/api/health` from the browser). Every page is wrapped by `routes/_layout.tsx`.
- `/about` has no islands (it ships no JavaScript at all). `/blog/[slug]` enumerates its paths with `getStaticPaths`, and `load` prepares the data.
- `/live` and `/users/[id]` are `mode = "ssr"` pages, for which `kamski start` performs load → render per request. The `load` of `/users/[id]` returns `notFound()` for an unknown id.
- The endpoints' source of truth is the declarations (`endpoint()`) in `endpoints/`: `GET /api/health` (public), `POST /api/echo` (with input validation), `GET /api/me` (with an authentication requirement). The `ctx` that `createCtx` in `kamski.server.ts` prepares is shared by the endpoints and every page's `load`.
- `routes/_middleware.ts` intervenes only in page responses (it does not apply to endpoints or static output). `routes/_404.tsx` becomes the 404 page, and files in `public/` are served as they are. API 404s are returned as JSON.

Cloudflare Workers output (`.kamski/cloudflare/`) is also generated, and runs by the same rules as Node, endpoints and `load` included.

```sh
pnpm install   # at the repository root
pnpm run build # -> dist/
pnpm run dev   # dev server (endpoints and dynamic pages can be checked too; island edits are reflected by HMR)
pnpm run start # runtime (runs dist's static output, the SSR pages, the endpoints, and the middleware)
```
