# Guide

A task-oriented walkthrough of building an app with kamski: installing, creating an app, writing pages, loading data, declaring endpoints, and deploying. For the design and the reasoning behind it, see [design.md](design.md) (the backend is covered in its "Backend" section).

## Install and create an app

kamski runs on Node with pnpm. The CLI ships with the frontend package:

```sh
pnpm add -D @kamski-js/frontend @kamski-js/backend
```

To scaffold a minimal project:

```sh
kamski new my-app
```

`kamski new` writes a minimal project (the templates are strings inside the package; it does not install dependencies). The generated project contains a static home page and one SSR page (`routes/now.tsx`), so both rendering modes are visible from the start.

The three commands you use day to day:

```sh
kamski dev     # dev server (127.0.0.1:5173): renders per request, endpoints included
kamski build   # writes dist/ (plus the Workers output under .kamski/cloudflare/)
kamski start   # runtime (127.0.0.1:8080): serves dist, SSR pages, and endpoints
```

Configuration is optional. When you need it, put a single `kamski.config.ts` at the app root and write it with the `defineConfig` helper. Directory names (`routesDir`, `islandsDir`, `endpointsDir`, and so on), the site title, and feature opt-ins such as `clientNavigation` and `openapi` live there. There is no config-level default for the rendering mode — that is deliberate (see below).

## Pages and rendering modes

Pages are files under `routes/`. The file path is the URL pattern: `[name]` matches one segment, `[...name]` matches the rest, and an `index` file stands for its directory. A page is a Preact component — a synchronous pure function of its props.

Each page renders in one of two modes:

- **SSG** — rendered at build time into static HTML in `dist/`.
- **SSR** — rendered per request by the runtime (Node, Bun, or Cloudflare Workers).

The mode is declared on the page itself:

```tsx
export const mode = "ssr";
```

The rule: **a page that has a `load` function must declare its mode**; without a declaration the build fails. A page without `load` and without a declaration is SSG. The framework does not guess the author's intent, and there is no global default in the config — the same stance as the backend's mandatory `output`/`auth` declarations.

Markdown files in `routes/` are pages too. Their frontmatter accepts a small, validated subset (scalars and one level of maps), and `title` / `meta` / `mode` in frontmatter connect to the same route-module contract.

Special files:

- `routes/_layout.tsx` — wraps every page under its directory; receives named slots and the page's `data`.
- `routes/_app.tsx` — the shell inside the document the framework assembles.
- `routes/_404.tsx` / `routes/_500.tsx` — the 404 and 500 pages. Both are always rendered at build time.
- `routes/_middleware.ts` — at the routes root only; applies to dynamic page handling and unmatched 404s, never to static output or endpoints.

## Loading data with `load`

`load` is the single source of page data. It is an async, server-only function that receives `{ params, request, ctx }` and returns serializable props:

```tsx
export const mode = "ssg";

export async function load({ params, ctx }) {
  const post = await ctx.db.posts.get(params.slug);
  if (post === undefined) return notFound();
  return { post };
}

export default function PostPage(props) {
  return <article>{props.post.title}</article>;
}
```

- On an SSG page, `load` runs at build time, once per concrete path. It runs with a synthetic request (`http://localhost`), so real request headers and cookies are not visible.
- On an SSR page, `load` runs per request with the real request.
- Dynamic SSG routes enumerate their concrete paths with `getStaticPaths()`, which returns `{ params }` entries only — data supply is `load`'s job.
- Redirects and 404s are expressed with the dedicated result values `redirect(url, status?)` and `notFound()`.
- `ctx` is shared with the backend: if the app root has a `kamski.server.ts` exporting `createCtx`, the generated entry calls it once at startup and passes the same `ctx` to every `load` and every endpoint handler. Without a server file, `ctx` is `{}`.

An SSR page can also declare an explicit render cache, `export const cache = { ttl, tags? }` (seconds). Requests carrying an `Authorization` or `Cookie` header never use or populate the cache.

## Islands

Interactivity is confined to islands. An island is a component registered explicitly with `defineIsland`, placed under `islands/`; its identity is its file name.

```tsx
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number }) {
  // ...
}

export default defineIsland(Counter, { trigger: "load" });
```

Pages without islands ship no JavaScript at all. Island props cross the server/client boundary through kamski's tagged-JSON serializer, which handles `Date`, `RegExp`, `Map`, `Set`, bigints, special numbers, signals, and shared/cyclic references — and rejects functions, symbols, and class instances. Island children are treated as static content. Hydration triggers (`load`, `idle`, `visible`, `media`, `only`) are declared per island; the default is `load`.

Every file under `islands/` is treated as an island and must default-export its `defineIsland(...)` result. A file without a default export fails the build with an error naming the file. Keep helper modules shared between islands outside `islands/` (for example in `lib/`).

State held in a module is not shared between islands: each island is bundled as its own entry point, so a signal or variable in a module imported by two islands is not one shared instance as far as the framework's contract goes. To share state between islands on the same page, use `sharedState(name, create)` from `@kamski-js/frontend/client` — one named value per page, created by the first island that asks for it:

```ts
import { sharedState } from "@kamski-js/frontend/client";
import { signal } from "@preact/signals";

export const cartLines = sharedState("cart-lines", () => signal<CartLine[]>([]));
```

Every island that asks for `"cart-lines"` receives the same signal. Keeping state across page loads (for example in localStorage) is a separate concern and stays the app's job.

## Endpoints

The API is declared with the backend package, not with page routes. Endpoint declarations live under `endpoints/` at the app root, one endpoint per file by convention (placement carries no routing meaning; the declaration carries the URL):

```ts
import { endpoint, v } from "@kamski-js/backend";

export default endpoint(
  {
    method: "GET",
    path: "/api/users/[id]",
    input: { params: v.object({ id: v.string() }) },
    output: v.object({ id: v.string(), name: v.string() }),
    auth: "public",
  },
  async (input, ctx) => {
    const user = await ctx.db.users.get(input.params.id);
    return { id: user.id, name: user.name };
  },
);
```

- `output` and `auth` declarations are mandatory. An endpoint with no `auth` cannot be defined (default deny); public endpoints say `auth: "public"` explicitly.
- Path parameters are part of the declaration: a path containing `[id]` or `[...path]` must declare exactly those names in `input.params` as an object schema. A mismatch in either direction is an error when the endpoint is defined.
- Input (params / query / body) is validated at runtime, and the handler's return value is checked against `output` at runtime. Validation failures are a 400 with structured issues; response validation failures are a 500.
- Dependencies arrive as handler arguments: static dependencies (database handles and the like) through the typed `ctx`, per-request values (such as the authenticated user) as requirement resolution values.
- At build time the declarations are collected into a static dispatch table. At runtime one integrated handler checks the dispatch table first, then static output, then dynamic pages, then 404. A path that matches a declaration with a different method returns the API's JSON 404 (not a 405, not the HTML 404).
- The build also generates a typed client into `.kamski/client.ts` from the declarations, and — with `openapi: { title, version }` in the config — an OpenAPI 3.1 document (default `dist/openapi.json`). For an endpoint whose body is declared with `multipart(...)`, the client sends the body as `FormData` instead of JSON: file fields are attached as files and the remaining fields in text form, so uploads go through the same typed call as everything else.

Sessions (signed cookies) and CSRF protection are available as requirements from the backend package (`sessionRequirement()`, `csrfRequirement()`); the login procedure itself is the app's job. The session value a handler receives from `sessionRequirement()` carries `destroy()`: calling it ends the session, and the clearing cookie is attached to the response automatically, whatever the handler returns — that is how a logout endpoint is written.

CSRF uses the double-submit pattern, and the client half is built in. When a session is created, the session manager issues the CSRF token as a second cookie (`kamski_csrf`) that JavaScript can read, next to the HttpOnly session cookie; a login endpoint returns both cookies with the session (for example via `withResponse`). The generated client reads the token cookie on every request and sends it as the `x-csrf-token` header automatically — no token handling in app code. Islands that need to know whether a visitor is signed in can read the same cookie with `readCsrfToken()` from `@kamski-js/frontend/client`; treat it as a display hint, since the server still enforces authentication on every request. Destroying the session clears both cookies.

## Testing

Both packages ship a testing subpath, so an app's tests run against the framework's own machinery instead of hand-assembled internals.

For endpoints, `createTestClient` from `@kamski-js/backend/testing` builds the dispatch table from the endpoint declarations themselves and serves it in-process. The client keeps a cookie jar, so login, session, and CSRF flows run exactly as they would over HTTP:

```ts
import { createTestClient } from "@kamski-js/backend/testing";

const client = createTestClient([login, me], { ctx });
await client.request("POST", "/api/login", { body: { email, password } });
const me = await client.request("GET", "/api/me");
```

`request(method, path, { body, formData, headers, cookie, csrf })` covers the common call shapes. `client.fetch` is a fetch-shaped function over the same jar: pass it to the generated client (`createClient({ fetch: client.fetch })`) to exercise client code against the real dispatcher. Each client has its own jar, so several signed-in users are several clients over one `ctx`.

For pages, a `load` result is props, a redirect, or a not-found. `@kamski-js/frontend/testing` exports the guards `isRedirectResult` / `isNotFoundResult` and `loadProps(result)`, which returns the props or throws when the load redirected or answered not-found:

```ts
import { loadProps } from "@kamski-js/frontend/testing";

const props = loadProps(await load({ params, request, ctx }));
```

In DOM tests, wrap the test client's fetch with `mirrorCsrfCookie` from the same subpath before stubbing it in as the global `fetch`. The wrapper mirrors the CSRF token cookie into `document.cookie`, as a browser would, so the generated client picks the token up by itself.

## Deploying

- **Static only**: an app with no SSR pages and no endpoints can be hosted as the plain files in `dist/`.
- **Node**: `kamski start` builds and serves the app (static output, SSR pages, endpoints) on 127.0.0.1:8080. Programmatically, the adapter is `@kamski-js/frontend/server` (`startServer`).
- **Bun**: `@kamski-js/frontend/bun` (`startBunServer` / `createBunHandler`).
- **Cloudflare Workers**: every build also writes a Worker entry and a wrangler configuration under `.kamski/cloudflare/`. Deployment itself is outside the framework — deploy the generated output with wrangler or an equivalent tool. On Workers, `ctx` and in-memory state (sessions, page cache) live only for the isolate's lifetime.

A complete working app is in `examples/basic` in the repository.
