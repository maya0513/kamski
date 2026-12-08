# kamski design notes

kamski is a small full-stack web framework. Pages are written as JSX (Preact) components, and each page picks one of two rendering modes: SSG (rendered at build time) or SSR (rendered per request). The backend's endpoint declarations carry the API, and JavaScript is shipped only for islands.

The design was built by examining each decision on its own terms and, where a preceding framework already had a good answer, borrowing it and saying so. The output model (islands, zero JS by default) comes from Astro, the file conventions from Fresh, and the insistence on no implicit compiler transformations from mizchi/sol (and its predecessor luna). For UI reactivity kamski uses Preact (a virtual DOM); Luna's fine-grained reactivity is outside what it sets out to learn.

This document collects the essentials of the current design. The details of behavior and contracts live in the tests, which are the source of truth; what belongs here is the judgment and reasoning that tests cannot express.

## Routing and route modules

### File conventions

- Routes are determined by files under `routes/` (the Fresh way). Patterns are spelled `[name]` (one segment) and `[...name]` (the rest). An `index` file stands for its directory. A trailing slash makes no difference.
- Special files: `_app` (the document shell), `_404` (the 404 page, emitted as `dist/404.html`), `_layout`, `_middleware` (only the one directly under `routes/`; nesting is not supported).
- The API is carried by the backend's endpoint declarations (`endpoints/`, below); pages have no API routes. If files remain under `routes/api/`, the build stops with an error that points at the migration path.
- `.md` files are pages too (Markdown pages). A collision with a component page of the same name is a build error. `.md` files under `api/` or starting with `_` are not treated as pages.

### The route module contract

A route module has one default export (the page component) and may have named exports. The contract is fixed as the `RouteModule` / `StaticPath` types in `src/routing/manifest.ts`. Hooks as named exports were chosen because they are tree-shakeable, greppable, and need no registration code.

- `mode` — the rendering mode declaration (`export const mode = "ssg"` or `"ssr"`). It is mandatory on pages that have a `load`; without a declaration the build fails. This follows the principle that the framework does not guess the author's intent, and the config holds no default rendering mode (the same thinking as the backend's mandatory `output`/`auth` declarations). A page without `load` and without a declaration is SSG. SSR pages are skipped, with a report, in the static build; the runtime and dev render them per request as load → render. `_404` and `_500` are always rendered at build time, and declaring `mode = "ssr"` on them is a build error.
- `getStaticPaths()` — required on dynamic patterns. Its only job is enumerating paths, returning an array of `{ params }`. Data supply is `load`'s job; entries that carry props are an error that points at the migration path. Writing it on a `mode = "ssr"` page is a build error (it is not silently ignored).
- `title` / `meta` — these two exports are how a page takes part in the head (falling back to the config's `title`). The tags emitted are a fixed mapping only (description, og:title, og:image, og:description); nothing is generated automatically. If the demands on the head grow, the extension shape is to add exports, not mechanisms.
- `load` — the single source of data. An async function that runs only on the server, receives `{ params, request, ctx }`, and returns serializable props. On SSG pages it runs at build time, once per concrete path; on SSR pages it runs per request. An SSG `load` runs with a synthetic request (`http://localhost`), so the headers and cookies of a real request are not visible. When the runtime renders `_404`, the real request is not passed to `load` either (rendering goes through the same path as at build time). Redirects and 404s are expressed with the dedicated result values `redirect(url, status?)` / `notFound()`. A result that cannot be expressed in a static build is not passed through silently: the page is skipped and the reason is reported. Reserved keys (`params` / `request` / `kamskiLoadResult`) cannot be used in props. The type of `ctx` can be supplied with type arguments such as `LoadContext<Ctx>` (otherwise it is `unknown`). A page's props type can be derived with `LoadProps<typeof load>`. For a page that needs a signed-in session, `requireSession(reader, request, redirectTo)` is the sanctioned guard: it reads the session through any reader with the session manager's shape (the backend's manager satisfies it structurally, so a page passes the manager it finds in `ctx`) and returns either the session or a redirect result for `load` to return — the page-side counterpart of the backend's session requirement, instead of each page hand-writing the read-and-redirect pair.
- `cache` — an explicit cache declaration for `mode = "ssr"` pages (`{ ttl, tags? }`). Writing it on an SSG page is a build error (it is not silently ignored). The contract is in the "Runtime (the server layer)" section.
- `streaming = true` — the opt-in to streaming SSR. The contract is in the "Streaming SSR (async boundaries)" section.

A page component must be a synchronous pure function that receives `{ ...props, params }`. That data has exactly one source, `load`, is what guarantees that the static build and the runtime render the same way.

### Document shell and layouts

`_app` and `_layout` are both ordinary Preact components that receive the page as `children`. Assembling the document (from `<!doctype html>` to `</html>`) is the framework's job; `_app` is the shell inside it. `_layout` wraps every page under the directory it sits in (nesting is the directory hierarchy itself) and, like a page, receives `params`. Layouts have no data-loading hook of their own. A layout also receives the named slots the page provided (`slots`) and the page's data (`data`). The root layout applies to `_404`.

### Named slots

A page can provide fragments for specific positions in the layout with `<Slot name="...">`. Only Slots at the top level of the tree the page returns are collected, and the content of a slot the layout does not render is not emitted (the same semantics as Astro's slots). Multiple Slots with the same name are concatenated in order of appearance. Collection uses no compiler: the framework calls the page component directly and takes the Slots out of the tree, which is why a page must be a pure function of its props alone. On a page with no layout, a Slot behaves as an ordinary component that renders its children in place.

### Markdown pages

A `.md` file in `routes/` is a page (Astro's Markdown pages). Conversion is left to marked (GFM is on by default) and no syntax of its own is added. Frontmatter accepts only a small, validatable subset (scalars and one level of maps); anything outside the grammar stops the build with an error carrying a line number. `title` / `meta` / `mode` connect to the route module contract of the same names, and the whole frontmatter becomes the module's `data`. Markdown pages with dynamic patterns are not supported and are a build error. MDX is not adopted, because of the policy of having no implicit compiler transformations.

### Endpoints (integration with the backend declarations)

The API is unified on the backend's (`@kamski-js/backend`) declaration style. Endpoints are placed under `endpoints/` at the app root (config `endpointsDir`), and each file default-exports an `endpoint({ method, path, input?, output, auth }, handler)` declaration. The declaration carries the URL; no automatic prefix is added. The details of declarations are in the "Backend" section of this document.

- The build discovers the endpoints and assembles the dispatch table inside the generated entry. If a page pattern and the declared path of a GET/HEAD endpoint overlap, the build fails rather than papering over it with runtime precedence.
- At runtime, one integrated handler first passes requests that match the dispatch table to the endpoints; if nothing matches, it proceeds to the integrated runtime (static output → dynamic pages → 404). If a declared path matches but only the method differs, it returns the API's 404 (JSON `{ error: "not_found" }`, not a 405) instead of passing the request to the pages. Dev serves by the same rules.
- `ctx` is shared between the frontend and the backend. `kamski.server.ts` at the app root (config `serverFile`) exports `createCtx`; the generated entry calls it once after startup and passes the same `ctx` to the endpoints and to every page's `load`. In an app without one, `ctx` is `{}`.
- Boundaries: `load`, endpoints, and the server file are server-side code and never leak into the browser bundle. The boundary for calling endpoints from the browser stays HTTP. On top of that, a typed client is generated from the declarations: the build (and dev) writes `.kamski/client.ts`, and `createClient()` calls receive their input types from the declarations' input schemas and their return types from the outputs. For an endpoint that declares a multipart body, the client sends a `FormData` body built from the declared fields instead of JSON: file values are attached as files, other values in their text form (arrays as repeated fields). A validation-failure 400 can be handled in types as a `ValidationError` (which carries the issues), and the `isValidationFailure` guard the client itself uses is exported for code that handles response bodies on its own.
- The client also carries the client half of the CSRF flow. On every request it reads the CSRF token from the JS-readable CSRF cookie the session manager issues (see the Backend section) and sends it as the `x-csrf-token` header, unless the caller configured that header explicitly; the cookie is re-read per request, so login and logout take effect without rebuilding the client. The cookie name is an option (`csrfCookieName`) for apps whose session manager renames it. `readCsrfToken()` exposes the same read to island code — its presence doubles as the client's signal that a session exists, a UI hint only; the server stays the authority.
- The form submission helper (`bindForm` in `@kamski-js/frontend/client`) is an island-only helper that binds a form's submit event. It collects the form's values and hands them to the app's `onSubmit`; performing the request itself — typically through the typed client — is the app's code inside `onSubmit`, not bindForm's. When `onSubmit` throws a `ValidationError`, bindForm displays its issues per field; failures other than validation go to the mandatory `onError` (they are not swallowed).
- OpenAPI: with `openapi: { title, version, file? }` enabled in the config, the build generates an OpenAPI 3.1 document from the declarations and schemas and writes it out (default `dist/openapi.json`). An endpoint that declares a raw output is written under its declared media type with no JSON schema, so the document describes what the endpoint actually returns.

## Islands

- The island boundary is explicit code, `defineIsland(component, options?)` — not a JSX directive or a compiler transformation (Sol/Luna's "no implicit transformations"). The build scans `islands/` and generates a client module per island.
- **An island's identity is its file name** (without the extension). SSR of an island with no corresponding file is an error, and same-named files in different subdirectories are a build error. File names must match `[A-Za-z][A-Za-z0-9_-]*`.
- **Every file under `islands/` is treated as an island.** A file without a default export fails the build (and dev) with a framework error that names the file and the rule, instead of surfacing as a bundler `MISSING_EXPORT`. Helper modules shared between islands belong outside `islands/`.
- Registration during SSR goes through a Preact context collector; the wrapper element is `<kamski-island …>`, and the module URL is the island's identity. Everything outside an island stays static HTML.
- Hydration triggers are Astro's vocabulary (load / idle / visible / media / only) respelled as the `trigger` option. The default is `load`, and the option itself can be omitted. An island's JS is not loaded until its condition is met.
- **An island's children are treated as static content.** They are not passed as props and are not serialized. In SSR they are rendered inside the island element; on the client, the loader takes that DOM out of the hydration reconciliation and moves it to the end. Islands can be nested inside children. Islands have no named slots (children only).
- The client loader (`mountIslands` in `@kamski-js/frontend/client`) reads the payload, dynamically imports the island's own module, and then schedules hydration according to the trigger. An `only` island is client-rendered (`render`); the others are hydrated (`hydrate`).
- Island code is emitted as one module per island (`assets/islands/<name>.js`), and only for islands actually used. The loader itself (`assets/client.js`) does not contain island code. There is no name registry.
- **Module-level state is not a sharing mechanism between islands.** Each island is a separate entry point; whether a module imported by several islands ends up as a single instance on the page is a bundling detail, not a contract, and code must not rely on it. The supported way to share state between islands on the same page is `sharedState(name, create)` from `@kamski-js/frontend/client`: a page-level registry holds one value per name, created lazily by the first caller, and sharing happens only where an island explicitly asks for a named value. Storing a signal in it is the usual shape. On the server the same call creates a fresh value every time, so nothing leaks between requests. Persistence across page loads (localStorage and the like) is separate and remains the app's job.

## Serialization

Island props are serialized with the tagged JSON encoding in `serializer.ts` and embedded in the document as a JSON payload in a script tag. `</` is escaped, so props cannot break out of the script element.

- What can be serialized: primitives (including bigint and the special numbers NaN, ±Infinity, −0), strings, booleans, Date, RegExp, plain objects and arrays, Map, Set, Preact Signals whose inner values are serializable, and shared and cyclic references among them (which round-trip as `id`/`ref` records). This list comes from Fresh's "serializable props".
- Functions, symbols, and class instances are rejected with a `SerializeError`. The TypeScript mirror is the `Serializable<T>` type, and the same boundary is held at the type level and at runtime.
- Decoding defines properties with `Object.defineProperty`, so a `"__proto__"` key becomes an own property rather than prototype pollution.
- The format is kept in-house so that it can be matched against the Lean model (below) and so that the boundary — Signals, −0, and typed rejection included — is managed in one place.

### Depth limits and Lean

Serialization has a depth limit, `maxDepth` (default 512), and rejects deeper payloads. This shape came from the Lean model. A naive recursive decode fails Lean's termination checker, and the model only goes through once it is given explicit fuel. That constraint also decided the TypeScript design. The exact scope of the proofs is in `proofs/README.md`.

## Build and output

- There are four CLI commands: `kamski build [root]`, `kamski dev [root]`, `kamski start [root]`, and `kamski new <name>`. `new` generates a minimal project (the templates are held as strings inside the package, and it does not install dependencies). The build reads the config, scans `routes/` to build the manifest, builds the generated entry with Vite, renders the SSG pages and writes static HTML, and skips SSR pages with a report.
- Pages without islands emit no scripts at all. The client loader is emitted as `assets/client.js` only when some page actually uses an island. "Zero JS by default" is a tested property.
- Client assets (the loader and the islands) are made in a single lib-format Vite build. Making them in separate builds could split the Preact instance and break hydration.
- In the server bundle, `@preact/signals` and `@preact/signals-core` are treated as externals and not bundled in. Bundling them would duplicate the instance, and SSR of an app without islands would fail with `Cycle detected` (a judgment confirmed by measurement).
- Files under `public/` are copied to the output as they are (Astro's convention). If a file in `public/` would be served at the same path as an SSR page, the build fails (so that a static file does not silently cover a page). Working files are generated under `.kamski/`, and the output destination defaults to `dist/`.
- Typed routes: the build and dev generate `.kamski/types.d.ts`, declaring `RoutePath` / `RouteParamsMap` / `RouteParams<P>`.
- No `@ts-nocheck` is attached to the generated entry. Generated code is also subject to type checking, and the checking happens on the user project's side. That the generated entry passes type checking is guaranteed by tests against fixture apps.

### Image optimization (build time)

Images are transformed at build time only, never at runtime (the same judgment as Astro's Image). Source images go in `images/` (config `imagesDir`). The build scans the supported formats (PNG / JPEG / WebP) and generates per-width variants (config `images.widths`: of the defaults 320 / 640 / 960 / 1280, those smaller than the source image, plus the source width; there is no upscaling) and WebP variants into `dist/images/`, fixing the dimensions and variant list in a generated manifest (`.kamski/images.ts`). Pages use the `Image` component, and a `src` that is not in the manifest is an error. The transformer is a replaceable boundary (`ImageTransformer`); the default implementation uses WASM codecs (`@jsquash/*`, optionalDependencies, dynamically imported at the point of use) and has no native dependencies. An app can point config `images.transformer` at its own transformer.

### Sitemap and RSS (build time)

Neither is given a runtime rendering path; both are written out as static files at build time (they are written after the `public/` copy, so generated files win over a same-named public file).

- Sitemap: `dist/sitemap.xml` is generated only when the config has `site`. Its targets are the concrete paths rendered by SSG, minus `/404` and `/500`.
- RSS: feed declarations go in `feeds/` (config `feedsDir`) and default-export a `feed()` declaration. `items` is an async function that receives the same shared `ctx` as `load`. The output is RSS 2.0. If two feeds' output paths collide, the build fails. In dev, `items` is re-run on every rebuild and the generated XML is served ahead of public files.

### Dev server

`kamski dev [root]` is a dev server (default 127.0.0.1:5173) that uses the same generated entry and the same rendering path as the build, and renders per request.

- Rendering is on demand, and endpoints are served in dev too (by the same rules as the integrated handler). While the build is failing, it returns an error rather than serving the last successful state.
- Change detection is by polling (300 ms); on detection it re-runs the ordinary build. Vite's watch was not relied on because, in environments where inotify is exhausted or does not fire (VMs, containers), changes were measurably missed. On success it notifies open pages over SSE and has them fully reload. Reflecting page and layout edits by this automatic reload is the contract; there is no state-preserving page HMR.
- HMR: island client modules alone are served by the embedded Vite dev server (middleware mode) with `@prefresh/vite`, and are reflected without a full reload. However, `useSignal` values are reset to their initial values by a prefresh update (the same behavior as plain Vite + prefresh). The dev loader is served from Vite's module graph (with a built loader, the Preact instance would split and hydration would break only in dev).

## Runtime (the server layer)

The server runtime is the layer that, with one integrated handler, serves the static output the build wrote and handles SSR pages and endpoints at request time.

- The core is an environment-independent fetch handler (`src/routing/runtime.ts`). It takes a `Request` and returns a `Response`, and uses no Node APIs. Rendering uses the same generated entry as the build and dev; no second rendering path is made. No state is held in module scope across requests.
- Adapters carry the environment dependence (listening, static file resolution, bindings). Implemented are Node (`startServer` in `@kamski-js/frontend/server`), Cloudflare Workers (`createWorker` in `./cloudflare`), and Bun (`startBunServer` / `createBunHandler` in `./bun`); `kamski start [root]` is a thin CLI wrapper over the Node adapter. The default is 127.0.0.1:8080, hardcoded like dev's 5173. It builds at startup and then serves. The server-start function names are not unified, because their meaning differs per package: the backend's `listen` is just a part that mounts a fetch handler on Node's http, while the frontend's `startServer` and friends are entry points that start an app, build included.
- Serving follows the integrated handler's rules (endpoints → static output → dynamic pages → 404). The runtime renders only `mode = "ssr"` pages, and does not read the config or scan `routes/` at request time (route composition is closed inside the generated entry).
- Pages are GET/HEAD resources: a request with any other method to a page's path gets a 404, for SSG and SSR pages alike (dev follows the same rule).
- Errors: if the app places `routes/_500`, that page is used for the 500 response to exceptions in `load` or page rendering. If `_500` itself fails or is absent, it falls back to a minimal 500 whose body carries only a fixed message (`internal error`) and no exception details (exception details can be followed through the observation hooks). Dev shows exception details as a development aid.
- Explicit cache for load pages: a `mode = "ssr"` page can declare `cache = { ttl (seconds), tags? }`. Only pages that declare it keep their render result in memory and skip re-running `load` for the TTL. As a safety-side rule, requests with an `Authorization` or `Cookie` header neither use nor populate the cache even when it is declared. Invalidation by tag is done by importing `invalidatePageCache(tags)` from the generated `.kamski/page-cache.ts` module in server-side code such as endpoints (the generated entry re-exports the same function).
- Observation hooks: `kamski.server.ts` can export `hooks` (`onRequest` / `onResponse` / `onError`). Hooks are notification-only: they receive snapshots of the request and response (frozen copies) and, as a further argument, the app `ctx` — the same object the endpoints and `load` receive — so observation state can live on `ctx` instead of module-level variables. There is no path by which a return value changes processing. Hook exceptions are swallowed (observation must not break the body of the work). In dev, only the dispatcher's hooks take effect.
- Response streaming: the Node adapter and dev write the response body as a stream. However, headers are not sent until the first chunk is read (to preserve the contract that a body failing immediately can still fall back to a 500).

### _middleware

The default export of `routes/_middleware` (directly under `routes/` only) becomes the middleware. The contract is the Fresh way: it receives `(request, next)`. Returning a `Response` without calling `next()` short-circuits; rewriting the headers of the `Response` that `next()` returns and returning that is also fine. Its scope is the runtime's dynamic page handling and the 404 when no page matches; it does not apply to static output or endpoints. Dev has the same scope. There is no mechanism for passing values from middleware to a page (data has exactly one source, `load`). The static build classifies `_middleware` but does not apply it.

### Adapter boundaries and Cloudflare Workers

The Cloudflare Workers adapter does not touch the core (`src/routing/runtime.ts`); it injects static resolution into the core as a "fetch entry + static assets (Workers Assets)".

- `kamski build` generates a Worker entry (`worker.ts`) and a wrangler-format configuration (`wrangler.jsonc`) under `.kamski/cloudflare/`. Nothing is added to `kamski.config.ts`. Deployment is not the framework's job; the generated output is deployed from outside with wrangler or the like.
- The Worker entry takes in the server bundle Vite built (`.kamski/server/entry-server.js`) — the same output the Node adapter loads, so the rendering path stays one. Static resolution goes through the Workers Assets binding (`env.ASSETS.fetch`). The generated wrangler configuration specifies `run_worker_first: true` and `html_handling: "none"` (so that static files also pass through the Worker first, aligning the semantics with Node).
- The contract is identical to Node's. `env` (bindings) is not passed to pages, `load`, islands, or middleware. The only place `env` reaches is the server file boundary: the adapter calls the generated entry's `bindEnv(env)` per request, and the generated entry accepts only the first call and passes it as the first argument to `createCtx`. On Node the argument is `undefined`. Because `ctx` is held in the module, on Workers it lives only for the isolate's lifetime. The in-memory session store and the page cache do not cross isolates either.
- Verification in a real environment is done on celld (the execution engine is workerd), confirming over HTTP that the main features respond the same as on Node. The generated configuration as-is also passes `wrangler deploy --dry-run`.

### Streaming SSR (async boundaries)

Page components stay synchronous pure functions, and asynchrony is placed only inside explicit boundaries (the same thinking as Sol's `ServerNode::async_`). The framework's `AsyncBoundary` component is that boundary, and it receives its content not as children but as a task function (`() => Promise<ComponentChildren>`). A boundary can be given a `fallback` (content shown until it resolves) and an `errorFallback` (content shown on exception).

- Enablement is an explicit per-page opt-in (`export const streaming = true`) and is meaningful only on `mode = "ssr"` pages. The HTML, outer parts and fallbacks included, is streamed first, and replacement chunks are streamed as each boundary resolves (in completion order). Islands can be placed inside boundaries, and it coexists with named slots.
- In a static build, the final HTML with all boundaries resolved is written out regardless of the streaming setting.
- Error rules: an exception inside a boundary does not become a whole-page 500; it falls to the boundary's error display (if there is no `errorFallback`, a default display that does not expose the exception's contents). Exceptions outside boundaries are a 500 page.
- A streaming page is not made a target of the page cache even if it declares `cache`. Fetches by CSR navigation get the resolved HTML from the generated entry (replacement scripts cannot run through innerHTML). The dev server reads the stream to the end and returns it as an ordinary page (correctness first). Nesting depth has a cap (100 generations); a boundary that exceeds it falls to the error display. Because replacement depends on inline scripts, under a delivery that forbids inline scripts by CSP the boundaries are not replaced (there is no nonce support).

## Backend

The backend-side component (`packages/backend`, package name `@kamski-js/backend`). It is a separate part from the frontend side and does not import the frontend's internals. Integration is done from the frontend side: the frontend's build collects the declarations and assembles the dispatch table, and the generated entry calls `kamski.server.ts`'s `createCtx` once and passes the same `ctx` to the dispatcher and to every page's `load`.

The core is fetch-shaped, `(Request) => Promise<Response>`, and no Node APIs are put into the core. Transport (the part that actually listens on Node's http) is pushed to the edge.

### The shape of usage

Endpoints are declared in code. Files are used only as a place to put them — "one endpoint per file" — and placement carries no meaning.

```ts
import { endpoint, v } from "@kamski-js/backend";

export default endpoint(
  {
    method: "GET",
    path: "/users/[id]",
    input: { params: v.object({ id: v.string() }) },
    output: v.object({ id: v.string(), name: v.string() }),
    auth: { requires: [currentUser] },
  },
  async (input, ctx, [user]) => {
    const found = await ctx.db.users.get(input.params.id);
    if (found === undefined) {
      return json(404, { error: "user_not_found" }); // business errors return a Response directly
    }
    return { id: found.id, name: found.name };
  },
);
```

- `input` (validation of params / query / body) is optional; declaring `output` (the response schema) is mandatory. The value a handler returns is always checked at runtime against `output`, and if it does not match, the result is a 500 (the contents are not exposed).
- For a response that is not validated JSON data — a stream or another raw body — `output` declares the media type instead of a schema: `output: raw("text/event-stream")`. The declaration stays mandatory; the handler then returns a `Response` directly, no body validation is performed, and returning a plain value instead is a 500 (`response_validation_failed`).
- A handler that returns a plain value can still attach headers and cookies: `withResponse(value, { headers?, setCookie? })` wraps the value, the wrapped value passes output validation as usual, the status stays 200, and the dispatcher applies the extras to the response. Issuing the session cookie at login is the canonical use.
- The `auth` declaration is also mandatory. What is public states `auth: "public"` explicitly, and what needs authentication declares a list of requirements. An endpoint with no specification cannot be created (default deny). An empty `requires` is also dropped at the moment of definition (because it would be a hole in default deny).
- The path parameters are part of the declaration. A path containing `[id]` or `[...path]` must declare exactly those names as an object schema in `input.params`; a mismatch in either direction (path parameters without a declaration, or declared names that are not in the path) is dropped at the moment of definition. Route table generation applies the same check, and the dispatcher fails closed (403) on a row that disagrees — the same three-layer treatment as the empty `requires` prohibition. Without this, an undeclared parameter would reach the handler as an empty `params` object, silently.
- Dependencies appear in two ways. Static dependencies (a DB, etc.) go through the typed `ctx` (the second argument); per-request values (the authenticated user, etc.) are requirement resolution values (the third argument). Both appear in the handler's arguments.
- Requirements compose by declared dependency. `requirement(name, [earlier, ...], resolve)` declares that its resolver consumes the values resolved by earlier requirements: the resolver's third argument is those values, in the order the dependencies are declared, and the dependent requirement runs only after its dependencies succeed. A dependency must be listed before its dependent in the same endpoint's `requires` list. A dependency that is missing or listed later, the same requirement listed twice, or two requirements sharing a name are all dropped at the moment of definition; route table generation repeats the check, and the dispatcher fails closed (403) on a table that disagrees. Because a dependency must precede its dependent, a dependency cycle cannot be expressed. Each requirement in the list is resolved once per request, so composition does not repeat the underlying work: in the canonical session → CSRF → role chain, the session store is read a single time.
- The `input` a handler receives contains only values that passed validation, and its type carries a brand (Validated).
- No middleware is built. Preprocessing is leaned on requirements and validation, and the order is fixed in the dispatcher.

At build time, the placement directory is scanned to collect the declarations and a static dispatch table (data) is generated. At runtime, a thin dispatcher that looks the table up processes requests in the order: access check → requirement resolution → input validation → handler → response validation.

For integration, the dispatcher has two faces. `dispatchRequest(routes, request, { ctx, ... })` returns `null` when no declared path matches at all, delegating to the caller (the frontend's integrated handler). However, when a declared path matches and only the method differs, it does not delegate; it returns the API's 404 (JSON `{ "error": "not_found" }`, not a 405). `createDispatcher(routes, ctx, options?)`, used standalone, is a wrapper that returns the same JSON 404 for the `null` case.

Body reading has a limit. A body exceeding the dispatcher's `maxBodyBytes` (default 1,000,000 bytes) gets a 413 `{ "error": "payload_too_large" }` before validation. JSON bodies are read as JSON without looking at the Content-Type. Multipart can also be chosen as the input form: declaring `input.body` as `multipart(v.object({...}))` reads with `request.formData()`, and file fields are declared with `v.file({ maxSize?, types? })`. Files are passed to the handler as typed values (`FileValue`), and size excesses and type mismatches are validation errors.

The shape of errors: validation failure is 400 `{ "error": "validation_failed", "issues": [...] }` (the issues' paths are prefixed with their source, `params` / `query` / `body`). No match is 404, exceptions are 500 `{ "error": "internal_error" }`, and response validation failure is 500 `{ "error": "response_validation_failed" }`. No typed error definitions are introduced.

### Structure

- `src/validation/`: the in-house validation library `v` (for this backend only; it is not shared with the frontend side). The parts are string / number / boolean / literal / null / optional / array / object / union, plus the query-only reinterpretation `v.coerce.number()` (a declaration placed in params / body is a definition-time error). For repeated query keys, only keys declared with an array schema collect all values; otherwise the first value is taken. The post-validation type is derived from the declaration (`v.Infer<typeof schema>`). Validation does not throw; failures are returned as a list of `{ path, code, message }`. Object validation returns a new value holding only the declared keys (the property that secret fields do not leak in responses rests on this).
- The validator's schemas **conform to the Standard Schema specification** (a decision). Each schema carries `~standard` (`{ version: 1, vendor: "kamski", validate }` and the type-level `types`), and `validate(value)` synchronously returns `{ value }` on success and `{ issues }` on failure. The internal Issue shape is kept for the dispatcher's 400 responses. Beyond what conformance requires, the kinds and features of schemas are not expanded.
- `src/endpoints/endpoint.ts`: the declaration API (`endpoint` / `requirement` / `json` / `multipart`). The shape of a declaration is also checked at runtime, and a missing `auth` specification or a missing `output` is dropped at the moment of definition. The same moment checks that `input.params` names exactly the path parameters. The module also holds the per-request queue of `Set-Cookie` values that the dispatcher attaches to the response (used by session destruction), the `withResponse` wrapper (headers and cookies on a plain-value return), and the `raw(...)` output declaration for responses that are not validated JSON.
- `src/endpoints/declaration-checks.ts`: the declaration consistency checks that the three enforcing layers share (definition in `endpoint()`, route table generation, and the dispatcher's fail-closed recheck): the params/path match, the `v.coerce` placement rule, and the requirement dependency rules (missing or late dependencies, duplicates).
- `src/endpoints/dispatch.ts`: the dispatcher, which builds a fetch-shaped handler from the static table and `ctx`. Rows where the table and the declaration's access disagree are made 403, fail-closed; a params declaration that disagrees with the path parameters gets the same treatment. After the handler runs, any `Set-Cookie` values queued during the request are appended to the response, whatever the handler returned. The handler's result is shaped against the output declaration: a `withResponse` wrapper is unwrapped (its value validated, its headers and cookies applied to the 200 response), and for a `raw(...)` output the handler's `Response` is the response while a plain value is a response validation failure.
- `src/endpoints/body.ts`: body reading (JSON / multipart, limit checking).
- `src/session.ts`: the session parts. Signed cookies (WebCrypto HMAC-SHA256, timing-safe comparison; missing, tampered, and unknown ids all fall to failure), a storage interface plus an in-memory implementation, and `createSessionManager`. Reading is composed in the form of requirements: `sessionRequirement()` (401 if there is none) and `csrfRequirement(sessionRequirement)`, which declares the session requirement as a dependency and checks the token against the session it resolved (403 `{ "error": "csrf_failed" }` on token mismatch; with no session, the session requirement's 401 answers first, and the store is read once for the pair). The CSRF flow is double-submit: alongside the HttpOnly session cookie, `createSession` issues the CSRF token (derived from the session id) as a second cookie that JavaScript can read — default name `kamski_csrf`, renamed with the `csrfCookieName` option — and the typed client attaches it as the `x-csrf-token` header automatically. Issuing happens where the session is created, so a login that creates a fresh session also refreshes the token; destroying a session clears both cookies (the pair is returned by `destroySession` / `destroySessionById` and queued together by the session context's `destroy()`). The value `sessionRequirement()` resolves is a session context (`SessionContext`): alongside `id` and `data` it carries `destroy()`, which deletes the session record and queues the clearing cookie (`Max-Age=0`) for the dispatcher to attach to the response, whether the handler returns a plain value or a `Response`. Handlers never receive the `Request`, so destruction is offered on the resolved value; `destroySession(request)` and `destroySessionById(id)` remain on the manager for use outside endpoint handlers. The authentication method itself (the login procedure and so on) is the app's job; the parts go this far.
- `src/server/hooks.ts`: the implementation of the observation hooks and the source of truth for their types. The frontend's integrated handler also uses this implementation (because the dependency direction is one-way, the source of truth is placed in the backend). Notification only; there is no path by which a return value changes processing. Every callback also receives the app `ctx`.
- `src/build/openapi.ts`: generates an OpenAPI 3.1 document from the declarations and schemas (`generateOpenApi`). Schemas are converted to JSON Schema from the internal descriptions each constructor holds, and a hand-written schema without a description is an explicit error. A raw output is written under its declared media type with no schema.
- `src/sse.ts`: the SSE foundation (`formatSseEvent` / `sseResponse` / `createSseStream`). It rides on the path where an endpoint returns a Response directly, and an SSE endpoint declares `output: raw("text/event-stream")`.
- `src/build/discovery.ts`: build-time table generation (discovery, duplicate checks, access declaration checks, generation of the table module). Because discovery imports the declaration modules, the top-level code of endpoint files is executed at build time (do not place top-level processing with side effects). The type of a table row is `RouteEntry`.
- `src/testing.ts`: the test harness behind the `./testing` subpath. `createTestClient(endpoints, { ctx, ... })` assembles the dispatch table from the declarations themselves (through the same `createRouteEntries` the build uses, so the definition-time and table-generation checks apply unchanged) and serves it in-process behind a cookie jar: `Set-Cookie` values from responses are captured and replayed, so session and CSRF flows run in tests exactly as they run over HTTP. Its `fetch` is fetch-shaped and plugs into the generated client, and each client carries its own jar, so several signed-in users are several clients over one `ctx`. It sits on its own subpath so test support never mixes into the production surface; the frontend's `./testing` subpath is the counterpart for pages and islands (load-result guards and unwrapping, and a fetch wrapper that mirrors the CSRF cookie into `document.cookie` for DOM tests).
- `src/routing/path.ts`: parsing of declared paths. Like pages, `[...name]` (the rest, limited to the last segment) can be used, and the matching rules are unified with the page side.
- `src/memory-ctx.ts`: an in-memory stub implementation of `ctx` (a placeholder). An internal module that is not included in the public surface (the index).
- `src/server/node.ts`: the minimal adapter for listening on Node. The source of truth for Node ↔ fetch conversion (`toFetchRequest` / `sendFetchResponse`) is here, and the frontend's adapters also use the same implementation via the `./node` subpath. Serving of integrated apps is carried by the one Node adapter on the frontend side; this `listen` is for using the backend standalone. The response body is written as a stream, but headers are not sent until the first chunk is read (to preserve the contract that a body failing immediately can be made a 500). Multiple `Set-Cookie` values are written as separate header lines via `getSetCookie()`: iterating a fetch `Headers` object would join them into a single comma-joined value, which is not a valid `Set-Cookie` header.
- `examples/basic/`: a working example (health / echo / user creation and retrieval). The requirement in `demo-auth.ts` is a frame demo, not real authentication.

### Quality

The same standards as the frontend side are imposed: `vp check` clean, all tests passing, 100% coverage (statements, branches, functions, lines). Mutation testing (mutator) is not put in the always-on gate; it is run only when the user instructs it.

Lint deviations follow the policy in the "Lint" subsection under "Quality" in this document; the reasons for the backend-specific overrides are as follows:

- Type assertions are allowed only at boundaries whose shape is fixed by contract: `src/endpoints/endpoint.ts` (assembling the validated input is the contract, and assertions are confined inside `endpoint()`), `src/validation/composite.ts` (runtime checks are the ground of the types, and assertions are confined to the junction points of inference; also allowing the declaration merging by which `v` holds a const and a type namespace under the same name), `src/build/discovery.ts`, `src/routing/route-table.ts`, `src/server/node.ts` (values at the Node:http boundary), and `src/endpoints/dispatch.ts` and `src/routing/match.ts` (index access on segments whose lengths have been confirmed).
- `default-case` and `typescript/consistent-return` off in `src/build/openapi.ts`: schema descriptions are a closed union, and the switch exhausts every kind, so no unreachable default is placed.
- `require-await` off in `src/memory-ctx.ts` and `src/session.ts`: answering an async contract with synchronous data is the job, and an async function containing no await is the correct shape.
- `no-await-in-loop` is allowed only for sequential processing where order is the contract: declaration discovery (deterministic order and identification of the failure point), resolution of requirements in declaration order, and streaming writes of response bodies.
- `no-console` off in `examples/basic/main.ts`: the startup log is this example's user interface itself. The allowances on the test side (taking confirmed values out with `as`, verifying that a type becomes empty) follow the same thinking as the frontend side.

The coverage exclusions are two: `src/index.ts` (a barrel) and `src/ts-reset.d.ts` (types only); neither contains runtime code that should be covered.

The `vp run` tasks take package.json's scripts as the source of truth; defining a same-named task in `vite.config.ts` makes the task graph loading itself fall over in a race. So run.tasks adds only bench, which is not in scripts (this point is also placed in a comment in the backend's `vite.config.ts`).

Formal verification is in stage 1 (type discipline: branding of validated values) and stage 2 (the Lean model); the model and proofs are in `proofs/BackendProofs.lean`. The correspondence between model and implementation: the fuel of the model's `validateF` is the counterpart of the fact that the TypeScript validation always terminates for finite input. The model's object-validation rule, "return a new value holding only the declared keys", is the same as the TypeScript object part, and the ground of the property "fields not in the response schema do not go out" is in this correspondence. The assumption that field names do not overlap (UniqueKeys) corresponds to the fact that the TypeScript shape is a Record and cannot express key duplication. The scope of the modeling is written in proofs/README.md.

### Undecided matters

- Storage: at present only an in-memory stub. SQLite is a candidate, but it is undecided, together with fixing the contents of `ctx`. Session storage is also only the in-memory implementation for now (the interface is replaceable).
- The authentication method itself: the session parts are provided, but the login procedure and the token verification method are left as the app's/library's job.
- Whether to keep runtime response checking always on in production: at present it is always on. There is room to reconsider it in balance with performance.
- When a handler returns a value, the status is fixed at 200 (for 201 and the like, return a Response directly). A method mismatch is a 404, not a 405.
- Requirements are placed under auth as "the generation of values that can refuse". Whether a general part for generating values (that does not refuse) is needed is for future consideration.

## Configuration

Configuration has a single source of truth: one dedicated `kamski.config.ts` (the single-config-file shape of Sol/Astro). It is written with the `defineConfig` helper. A helper rather than a plain object export, because TypeScript needs the types and completion.

All items are optional: `routesDir` (`routes`), `islandsDir` (`islands`), `outDir` (`dist`), `publicDir` (`public`), `endpointsDir` (`endpoints`), `feedsDir` (`feeds`), `imagesDir` (`images`), `serverFile` (`kamski.server.ts`), `title` (`"kamski app"`), `lang` (`"en"`), `clientNavigation` (`false`), `openapi` (unset), `site` (unset; an absolute URL; setting it generates the sitemap), `images` (unset; `widths` / `quality` / `transformer`). Directory settings and `serverFile` must be non-empty relative paths; absolute paths and paths containing `..` segments are rejected. `site` must be an absolute http(s) URL, and a trailing slash is removed at resolution time. `images.widths` must be positive integers and `images.quality` an integer from 1 to 100; invalid values fail at resolution time.

`clientNavigation: true` is an explicit opt-in that enables CSR navigation (HTML-swapping screen transitions). In an app where it is enabled, the loader intercepts clicks on ordinary same-origin links, fetches the new page's HTML and swaps the body, updates the history, and hydrates the new islands. Clicks outside the target set, and failures to fetch or swap, fall back to ordinary navigation.

## Package shape

There are two packages. The frontend side is `@kamski-js/frontend` (`packages/frontend`), with subpath exports: `.` (the user-facing surface), `./client` (the browser loader), `./vite` (the Vite plugin), `./build` (the build body the CLI wraps), `./dev` (the dev server), `./server` (the Node adapter), `./cloudflare` (the Workers adapter), `./bun` (the Bun adapter), `./testing` (test support for apps), `./internal` (the surface of internal parts that generated code imports; not a user-facing API). The backend side is `@kamski-js/backend` (`packages/backend`), with subpath exports `.` (the declaration and dispatch surface), `./build` (route table generation), `./node` (the Node adapter), and `./testing` (the in-process test harness); its design is in the "Backend" section of this document. Both packages are published on npm. The backend does not import the frontend's internals; after integration the dependency is one-way, frontend → backend. The default image transformer's codecs (`@jsquash/*`) are optionalDependencies, so they are not installed into apps that do not use image optimization.

On names: the npm `@kamski` scope is unavailable (it is another user's name), so the packages are placed in the `kamski-js` organization scope. The framework's name and the CLI's bin name remain kamski.

The peer dependencies are `preact` and `@preact/signals` (the app owns the UI runtime; the same as Astro/Fresh). `preact-render-to-string` and `vite-plus` are ordinary dependencies (used only inside the framework). The JSX runtime is fixed to Preact's automatic runtime, by the `@kamski-js/frontend/vite` plugin and the build's own oxc options.

## Toolchain

- mise: Node (LTS), pnpm (latest), elan for Lean. The version pins live in their respective files (`mise.toml`, `lean-toolchain`, and so on), which are the source of truth.
- A strict set of TypeScript flags (strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, verbatimModuleSyntax, etc.) and `@total-typescript/ts-reset`.
- Preact and `@preact/signals` (versions: package.json is the source of truth).
- Vite+ (VoidZero): one `vite.config.ts` gathers the configuration for Vite, Vitest, Oxlint, Oxfmt, and tsdown (`vp pack`); `vp run` is the task runner and `vp check` is the single gate for format + lint + type checking.

## Quality

### Comments

No comments are written in source, tests, or benches. Intent and contracts are expressed in test names and assertions, and explanations users need are placed in this document. There are exactly two exceptions. Config files (`vite.config.ts`, `mutator.config.ts`, an app's `kamski.config.ts`, etc.) may carry concise comments giving the reasons for settings (the detailed reasons are placed in this section). The other is Vitest's `@vitest-environment` directive, which can only be written in comment form and is a functional specification; like a shebang, it is not counted as a comment.

### Lint

All 7 categories are set to `error`; in addition to type-aware lint, type-checking lint (`typeCheck: true`, where real TS diagnostics become lint errors) and `denyWarnings: true` are enabled. The policy is common to both packages, and every deviation and its reason is written here. On the config file side, only the gist of the reason is placed in a comment.

Rules turned off globally, and why:

- `no-undef`: tsc with strict + noUncheckedIndexedAccess is a superset.
- `no-undefined`: under exactOptionalPropertyTypes, `undefined` is a first-class value, and forbidding the literal gains nothing.
- `id-length`: short names are idiomatic in small scopes.
- `no-magic-numbers`: numeric literals in tests and named local expressions are clearer than a table of constants.
- `no-async-await`: a rule that forbids async/await itself; Promise chains are not thereby clearer.
- `no-optional-chaining`: optional chaining is an idiom tsc checks.
- `no-rest-spread-properties`: object spread/rest is the idiom for props, config, and validation results.
- `prefer-readonly-parameter-types`: forces deep-readonly on every parameter. DOM nodes and Preact vnodes do not use it even in their own types.
- `func-style`: function declarations are used deliberately. Neither is safer.
- `no-use-before-define`: declaration order inside a module is not dangerous. Function declarations are hoisted, and placing helpers below the API is natural.
- `sort-imports`, `sort-vars`, `sort-keys`, `one-var`: member/key ordering is formatting's territory, and oxfmt owns it.
- `no-ternary`: small ternaries are clearer in this codebase than if/else ladders.
- `no-null`: null is part of the API contracts in use (in the frontend, DOM/Preact; in the backend, JSON's null, which is the very thing being validated).
- `import-style`: the namespace-import doctrine conflicts with Node's named imports.

Complexity is budgeted, not banned: complexity ≤ 20, max-statements ≤ 50, max-lines-per-function ≤ 150, max-lines ≤ 400.

Per-file overrides are placed only where the boundary genuinely differs. The patterns of reasons are:

- Console allowed (`no-console` off) only where console is itself the user interface: the CLI and the dev server's logs. In addition, places that keep console as the last resort in a double failure, where the failure's destination itself throws (the CSR navigation fallback, a form's onError).
- Type assertions allowed (`typescript/no-unsafe-type-assertion` off) only at dynamic boundaries whose shape is fixed by contract and validated at runtime: the generated server bundle and config loading, discovery-only entries, the default export of the @jsquash codecs, app-provided transformers that are validated at runtime, values Node's http server always sets, hydration payloads that are crossed after runtime validation, and the junction points between types derived from declarations and runtime conversions. The backend-specific ones are in the "Backend" section.
- `typescript/non-nullable-type-assertion-style` allowed: because `!` is banned project-wide, where an assertion is needed at a boundary the `as` form is used.
- `no-await-in-loop` allowed only for sequential processing where order is the contract: streaming writes of response bodies, ordered resolution of static candidates, directory scans, and Vite builds that share a working directory. On the backend side, declaration discovery and requirement resolution are in the same situation.
- Other individual allowances: `unicorn/no-useless-undefined` off in `src/serializer.ts` (decode must return undefined explicitly), `max-classes-per-file` off in `src/client/api-client.ts` (the inheritance relation of the two error types is the subject), `no-template-curly-in-string` off where the generated entry's source contains literal `${...}`, and a `new-cap` exception in `src/routing/manifest.ts` (limited to method names only).
- Overrides for tests and benches include, beyond relaxations of the unsafe-* family and omissions of explicit type annotations, ones where the thing being verified is itself the reason (a test that verifies a type becomes empty, etc.).

### Tests and coverage

100% of lines/functions/branches/statements is a hard gate in `vite.config.ts`. There are only five exclusions (none of which contains runtime code that should be covered): `src/index.ts` and `src/internal.ts` (barrels of re-exports only), `src/ts-reset.d.ts` and `src/routing/middleware.ts` (types only), `src/cli/cli-entry.ts` (the process-entry shim; verified end to end through the built bin).

The tests include per-module unit tests, fast-check property tests for the serializer, happy-dom tests for the client loader (selected by the `@vitest-environment` directive at the top of the file), integration tests that build fixture apps, tests that actually start the dev server and the runtime server, and parity tests for the Node and Workers adapters. The same standard is expected of apps built with the framework, so the means ship with it: the `./testing` subpaths described under "Package shape" are what an app's tests are written against, instead of hand-assembling dispatch tables or peeking at load-result internals. Mutation testing (mutator) is not put in the always-on gate; it is run only when the user instructs it (100% tests and formal verification are always mandatory).

### Proofs

In `proofs/` there are Lean models and proofs. The claims extend to properties of the models, not to proofs of the TypeScript implementation itself. Details are in `proofs/README.md`.

### Benchmarks

The framework's hot paths (router, serializer, render, etc.) are measured with mitata. The measurement method is in each package's `bench/README.md`, and the current characteristics and numbers are in docs/performance.md.

## Current limitations

In addition to the current limitations, things that were decided, as policy, not to build are also stated here.

- The runtime adapters are Node, Cloudflare Workers, and Bun. `env` bindings are passed only to the server file (`createCtx`) and are not exposed to user code (pages, `load`, islands, middleware) — this is policy, not an unimplemented item. `ctx` and in-memory state (the session store, the page cache) do not cross isolates. Deployment is outside the framework's scope and is done with wrangler or the like on the generated `.kamski/cloudflare/`.
- HMR targets island client modules only. Page and layout edits are reflected by full reload. Also, `useSignal` values are reset to their initial values by a prefresh update (the normal behavior of Vite + prefresh).
- Island children are static content only, and named slots will not be built until they are needed.
- `_middleware` is applied at runtime only for the one directly under `routes/`. Nested middleware will not be built. The backend has no middleware.
- Page components must be synchronous pure functions, and async pages will not be built (asynchrony exists only in `load` and inside `AsyncBoundary` tasks). There is no ISR. Streaming SSR replacement depends on inline scripts, and there is no CSP nonce support.
- Markdown pages are static patterns only; dynamic patterns are a build error. There is no MDX.
- The sitemap is generated only when `site` is configured, and targets only paths rendered by SSG. RSS is generated only at build time (and at dev rebuilds). Image optimization is also build-time only, and the supported formats are limited to PNG / JPEG / WebP (no upscaling).
- The Lean proofs are about models of the form, not about the TypeScript code.
- Benchmarks are development-time numbers on a single machine, and are not a CI gate.
