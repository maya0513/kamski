# kamski

English | [日本語](README.ja.md)

kamski is a full-stack web framework built around declarations. Pages declare how they render and how navigation reaches them, and APIs declare their input, output, and authentication. The frontend and backend work together in one app, and each side also works on its own.

kamski is pre-1.0 software under active development.

## Features

- **Pages** — JSX pages with Preact, rendered at build time, per request on the server, or in the browser. JavaScript is sent only for islands and browser-rendered pages.
- **Navigation** — Document loads, HTML swap navigation, and SPA transitions, declared per page.
- **Endpoints** — Backend APIs with validated input and output, explicit authentication, a generated typed client, generated forms, and OpenAPI generation.
- **Content** — Markdown and data collections with typed references, image optimization, sitemap and RSS generation, and internationalization.
- **Server features** — Sessions, CSRF protection, password reset and change, a mail outbox, rate limiting, page caching, streaming rendering, typed SSE, WebSockets, background jobs, file storage, and observability hooks.
- **Deployment** — A Node.js runtime and generated Cloudflare Workers output, with memory, SQLite, D1, and Workers KV stores.

## A page

Each page is a JSX component. A page declaration declares its rendering mode and how it loads data.

```tsx
// routes/index.tsx
import { definePage, type PageProps } from "@kamski-js/frontend";

export const page = definePage({
  render: "server",
  load: async () => ({ message: "Hello from kamski" }),
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.message}</h1>
    </main>
  );
}
```

A route segment in brackets binds one path segment, as in `routes/articles/[slug].tsx`. A rest segment binds the remaining segments as an array, as in `routes/browse/[...path].tsx`: each element is one decoded segment, so an encoded slash stays one element (`["a/b"]` is distinct from `["a", "b"]`). A static page enumerates each level in `getStaticPaths` as the same array of single safe segments, so it cannot declare an element containing `/`. In a page cache tag template, `{path}` expands to the segments joined with `/`.

A dynamic page declares its path parameters with the same schema vocabulary as an endpoint, and a server or client page declares the search parameters it reads the same way:

```tsx
import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),
  render: "server",
  searchParams: v.object({
    page: v.default(v.coerce.number({ int: true, min: 1 }), 1),
    tag: v.optional(v.array(v.string())),
  }),
  load: ({ params, searchParams }) => ({ id: params.id, page: searchParams.page }),
});
```

`load`, the page component, layouts, and `title`/`meta` receive the validated, converted values; raw segment strings and `URLSearchParams` are not handed over. A dynamic page without a `params` declaration is a build error, and a page without a `searchParams` declaration receives an empty object. The schema decides conversion, required and optional fields, defaults (`v.default`, only where written), and repeated keys: an array field collects every value, a scalar field takes the first. Undeclared search keys are ignored and not passed on; `v.object(shape, { strict: true })` rejects them instead. A path parameter that fails its schema answers `404` without falling through to another route, and a search parameter that fails answers `400` with the validation issues. The same declaration is checked on the server, in swap and SPA navigation, and at build time: enumerated static params that fail are a build error, a static page cannot declare `searchParams`, and `cache.varyQuery` may name only declared search fields. Markdown pages declare nothing; their params are the segment strings (a rest segment as `string[]`).

`pageHref(page, pattern, input)` builds a link from the same declaration, so a misspelled parameter name or a value of the wrong type is a type error: `pageHref(page, "/items/[id]", { params: { id: "7" }, searchParams: { page: "2" } })` answers `"/items/7?page=2"`.

The declared route spelling is the only canonical URL: a URL that differs only by a trailing slash or consecutive slashes answers `308` to the canonical URL with its query string kept, and a variant with no corresponding route answers `404`. Content is served only at the canonical URL, in the dev server, the built server, and swap and SPA navigation alike; encoded slashes (`%2F`) and wildcard captures are never rewritten. Declaring a route, endpoint, feed, or health path with a trailing slash or consecutive slashes is a build error (the root `/` is the one exception). Static output writes the trailing-slash redirects for rendered pages and feeds into `_redirects`, ahead of any `_redirects` of your own; a static host that ignores `_redirects`, and consecutive-slash variants that `_redirects` cannot express, are the host's behavior, not the framework's.

Prefetch is off by default. A page opts in beside the transport it names — `navigation: "spa"` or `navigation: "swap"` with `prefetch: { on: "intent", freshFor: "30s" }` (a markdown page declares the same pair in frontmatter) — and the declaration means the same on both transports: hovering, focusing, or touching a link to the page fetches its navigation payload ahead of the click (the page chunk and its `load` result for SPA, the HTML for swap), and following the link within `freshFor` reuses it instead of fetching again. Nothing is prefetched from the viewport, and a page view counts only when navigation commits. A response marked `no-store` or `private`, or carrying `Set-Cookie`, is never retained or reused; a declared mutation or an auth change discards every retained prefetch, and an expired one is fetched again. Pages whose auth dependence cannot be observed — personalized responses without those markings, or a custom `fetchHtml` whose headers are hidden — stay outside prefetch: mark personalized responses `private` or `no-store`, or leave the page undeclared.

Interactive parts of a page are islands. Each island declares when it hydrates.

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

Mutations require JavaScript by default: generated forms and islands call endpoints from the browser with the generated client, and a state-changing endpoint accepts only that fetch transport unless it declares otherwise. With JavaScript disabled, static and server-rendered pages still read and ordinary links still navigate, but signing in, submitting a generated form, and every other state-changing action does not run. Spread the generated form attributes onto the form element — `<form {...formControls.attrs} ref={formRef}>`, or `attrs(params)` for an endpoint with path params — so a submit before hydration or without JavaScript posts to the endpoint instead of putting field values in the URL; the endpoint refuses that document navigation before the handler with an HTML error, and the mutation does not run. An endpoint that must accept a mutation without JavaScript declares `transport: ["fetch", "form"]` (or `["form"]` alone) together with the document answer, `formResponse: { redirect: "/thanks" }` or `formResponse: { page: "<!doctype html>..." }`; declaring the form transport without a form response is a build error. A native form submission to a declared endpoint runs the same handler with the form fields as the body, answers success with the declared redirect or page, and answers failure with an HTML error; the generated client's multipart fetch stays on the fetch transport and is not mistaken for a native form. The build report and OpenAPI document list each endpoint's transport.

## An endpoint

Each API endpoint declares its method, path, input, output, and authentication; the typed client is generated from the same declaration. Endpoints are discovered by scanning the `.ts` modules in the endpoints directory (`endpoints` by default). A declaration elsewhere must be imported and re-exported from a module there; a declaration discovery cannot reach is a build error.

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

Path params bind the same way: a rest segment is declared with an array of segment schemas (`path: "/files/[...path]"` with `params: v.object({ path: v.array(v.string()) })`), the handler receives a `string[]`, and the generated client percent-encodes each element, omitting the segment for an empty array. OpenAPI writes the path as `/files/{path}` with an array parameter marked `x-kamski-rest`.

An endpoint declares any of `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`, `PATCH`, and `DELETE`. A bodyless answer declares `output: noContent()`: the handler returns nothing, or `withResponse(undefined, { headers })` when the answer carries declared headers, and the response is `204` with no body and no content type. A `HEAD` endpoint declares `noContent()` too and answers `200`; a body output on `HEAD` and the status `205` are declaration errors.

Optimistic concurrency control stays app code: the app owns the version field, returns it in the body and as an `etag` response header declared in `responseHeaders` and supplied with `withResponse`, and declares `if-match` as an optional `input.headers` field so the handler itself answers `428` when the tag is missing and `412` when it is stale, both as declared error responses carrying the current `etag`. The generated client returns `{ body, headers }`, where `headers` carries only the declared response headers under lowercased names — `required: true` typed `string`, the rest `string | undefined` — so `headers.etag` passes straight into the next `If-Match`. A declared error carries its declared headers on the thrown `DeclaredApiError`. A header declaration shared between endpoints keeps its literal types with `as const`. Response headers are not readable through `subscribe()` or `socket()`.

`v.email()` and `v.date()` validate an email address and a `YYYY-MM-DD` calendar date (leap-year rules included; `2027-02-29` and year `0000` are rejected) and pass the value through unchanged — no trimming, lowercasing, or domain conversion; normalization and date bounds belong to app code. Both reach OpenAPI as `format` and the generated form field binding as `type`. Where a malformed address and an unknown account must answer identically, as in a password reset request, declare a bounded string instead of `v.email()` and answer uniformly from the handler.

## Page cache invalidation

A cache tag is declared once with `defineCacheTag` and shared by the pages that carry it and the endpoints that invalidate it; string tags are not accepted anywhere. The declaration carries the tag template, and `.for({...})` fills its placeholders, so the store still receives plain tag strings derived from the typed reference.

```ts
// server/cache-tags.ts
import { defineCacheTag } from "@kamski-js/core";

export const booksTag = defineCacheTag("books");
export const bookTag = defineCacheTag("book:{slug}");
```

A page lists declarations in `cache: { tags: [booksTag, bookTag], ttlSeconds: 60 }`, and `withCacheTags(props, [bookTag.for({ slug })])` adds load-returned tags in the same form. Every state-changing endpoint declares `invalidates` — `invalidates: []` when it invalidates nothing; omitting the field is a declaration error, and safe methods declare no invalidation. The declaration is either a static list, `invalidates: [booksTag]`, or a function of the validated input and the handler result, `invalidates: ({ input, result }) => [booksTag, bookTag.for({ slug: result.slug })]`, which may be async. A `csv()` output declares `invalidates: []`, because its response is not complete when it is returned.

The framework evaluates the declaration after the handler's success response is validated and awaits the invalidation, through the same store `defineServer`'s `pageCacheStore` binds, before answering. Declared error responses, handler failures, and invalid results do not invalidate, and an idempotency replay does not run it again. There is no hand-written invalidation call and no `onFailure` declaration: if invalidation itself fails, the request answers `500` instead of the success response, and the idempotency claim is released so a retry runs the handler again — the mutation may already have applied, so the handler must tolerate that retry. Static templates are checked at build time against the page cache declarations, and an unknown template is a build error; in an app without pages, any invalidation declaration is a build error.

## Rate limits

An endpoint declares independent rate limits as a `rateLimits` array, for example one limit per account and one per client IP on a login endpoint:

```ts
rateLimits: [
  { limit: 5, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  {
    key: "ip",
    limit: 20,
    onMissingIp: "reject",
    store: (ctx) => ctx.rateLimitStore,
    windowSeconds: 900,
  },
],
```

Every declared limit is checked on every request. A limit counting `requests` consumes even when another limit denies the request; a limit counting `failures` records a failure only when the handler answers a declared error, and `resetOnSuccess` clears only the limits that declare it. A denied request answers `429` with `retry-after` set to the longest wait among the denying limits. Declaring the same key twice creates two independent buckets. IP keys aggregate IPv6 addresses by their `/64` prefix.

A `key: "ip"` limit must declare `onMissingIp`: `"reject"` refuses a request whose client IP is unknown with `429`, and `"shared"` counts such requests in one shared bucket. A custom key function receives `info.clientIp` as `string | undefined` and decides itself. The transport supplies the client IP: Node from the socket peer, Workers from the declared `trustedClientIpHeader`, and a custom adapter by calling `setClientIp`. A worker refuses to start when an endpoint rejects unknown IPs but no `trustedClientIpHeader` is declared. Forwarding headers are otherwise ignored.

## Endpoint idempotency

An endpoint that must not run twice for one logical operation, such as placing an order, declares `idempotency`. The declaration states the whole policy: which authenticated principal the key is scoped to, how long a claim is held while the handler runs and after it completes, the largest response stored for replay, and the store that holds the claims.

```ts
idempotency: {
  maxStoredResponseBytes: 65_536,
  principal: (_input, _ctx, [session]) => session.data.userId,
  retainCompletedMs: 86_400_000,
  retainPendingMs: 60_000,
  store: (ctx) => ctx.idempotencyStore,
},
```

The client sends the key as the `Idempotency-Key` header, one key per logical operation. The generated client generates a fresh key for each `request()` call to a declared endpoint; the caller supplies `idempotencyKey` explicitly when a retry of the same operation must reuse the key, for example a checkout form that keeps one key while the cart is unchanged. A declared endpoint refuses a request without a key with `400` (`idempotency_key_required`) and a malformed key with `400` (`idempotency_key_invalid`); a key is 1 to 512 visible ASCII characters. Sending a key to an endpoint that does not declare idempotency is also a `400` (`idempotency_key_not_declared`); an endpoint that declares `idempotency-key` in its own `input.headers` handles the header itself instead.

Keys are scoped to the endpoint and to the principal the declaration returns, so the same key from two users names two operations. The principal comes from the authenticated requirements, as in the example; on a public endpoint it can only come from the input, and then it partitions keys without authenticating anyone. The first request with a key claims it and runs the handler. A repeat with the same key and the same validated input replays the stored response, including a declared error response, with an `idempotency-replayed: true` header. The same key with a different input answers `422` (`idempotency_key_reused`), and a repeat while the first request is still running answers `409` (`idempotency_in_progress`): retry the same request with the same key after a wait. Authentication and input validation run before the claim, so their failures never hold a key, and a rate limit denial is not stored. These answers are part of the endpoint's typed errors and of the generated OpenAPI document, which also carries the required header parameter and the `x-kamski-idempotency` policy extension. A handler failure that is not a declared error response releases the claim, so a retry executes again.

`retainPendingMs` bounds how long a running claim blocks duplicates, `retainCompletedMs` how long the completed response replays (`0` keeps only the concurrent guard), and `maxStoredResponseBytes` the stored response; a larger response is returned but not stored, so a repeat executes again. The store bounds its entry count with `maxEntries`, evicting the entries closest to expiry first. `createMemoryEndpointIdempotencyStore` serves tests and single-process use, `createSqliteEndpointIdempotencyStore` from `@kamski-js/stores/sqlite` serves Node, and `createD1EndpointIdempotencyStore` from `@kamski-js/stores/d1` serves Workers, usually bound from the environment with `defineDeferredEndpointIdempotencyStore`. The declaration is rejected where replay cannot be honest: safe methods, raw, CSV, SSE, and socket outputs, and multipart bodies.

The guarantee is exactly as wide as the store's declared [scope](#store-scope), and it is not exactly-once execution. The pending retention is a lease: declare it longer than the handler can run, or a duplicate can claim the key and execute concurrently. Replay also ends early on expiry, eviction, an oversized response, or a failure to record the completion (the response is still returned; the failure is reported through `onError`). A claim that cannot be recorded refuses the request with `500`. Side effects already performed are never rolled back by a replay.

## Signed webhooks

A provider delivery authenticated by a signature over the raw body declares `webhook`. The payload schema stays in `input.body`; the seam declares the media type, the signature header, and the verification the app owns, because the signature scheme differs per provider:

```ts
{
  auth: "public",
  input: { body: v.object({ amount: v.number(), orderId: v.string() }) },
  method: "POST",
  output: v.object({ ok: v.boolean() }),
  path: "/api/webhooks/payment",
  webhook: {
    contentType: "application/json",
    signatureHeader: "x-payment-signature",
    verify: ({ rawBody, signature, ctx }) =>
      verifyHmac(ctx.paymentWebhookSecret, rawBody, signature),
  },
}
```

The framework owns the order: it reads the raw bytes under the same `maxBodyBytes` cap as every other body, calls `verify` with the exact bytes, the signature header value, a copy of the headers, and the ctx, and only then parses and validates the body into `input.body` and runs the handler. `verify` returning anything but `true`, throwing, or a missing or empty signature header all answer the same `400` (`webhook_signature_invalid`) without running the handler, so the response does not separate those cases; a thrown verification error is still reported through `onError`. A body over the cap answers `413` before verification, and a media type other than the declared one answers `415` after a valid signature. The declared media type is `application/json`, a `+json` media type, `application/x-www-form-urlencoded` (where `v.coerce` and array fields work as in a multipart body), or `text/plain`.

The signature is the authentication, so a webhook endpoint declares `auth: "public"`. A session or CSRF requirement beside it, a safe method, a multipart body, a streamed or CSV output, and declaring the signature header again in `input.headers` are declaration errors. `idempotency` cannot be declared beside `webhook`, because the provider does not send an `Idempotency-Key`; deduplicate deliveries on the provider event identity or on the state transition itself, as the shop example does when a repeated payment delivery finds the order already paid. Rate limits apply after verification and validation, so they bound the handler and not the verification work. The generated OpenAPI document carries the required signature header parameter, an `apiKey` security scheme for it, the declared request media type, the uniform `400`, and the `x-kamski-webhook` extension. The generated client marks the endpoint and refuses to call it or build a form for it, because the signing secret belongs on the server.

## CORS

Cross-origin browser use is declared per endpoint with `cors`. The declaration names the origins and the response policy; the allowed methods and request headers are derived from the endpoint declarations:

```ts
{
  auth: "public",
  cors: {
    exposeHeaders: ["x-request-id"],
    maxAge: 600,
    origins: ["https://partner.example"],
  },
  method: "GET",
  output: v.object({ items: v.array(productOutput) }),
  path: "/api/products",
}
```

`origins` is a non-empty list of serialized `http` or `https` origins (scheme, host, and a non-default port when needed, with no path), or exactly `["*"]`. `credentials: true` beside `["*"]` is a declaration error, as are unknown fields such as `allowMethods` or `allowHeaders`: `Access-Control-Allow-Methods` is derived from the methods of the same path whose CORS declaration allows the origin, and `Access-Control-Allow-Headers` from the body `content-type`, the declared `input.headers`, the `idempotency-key` header when idempotency is declared, and requirement header parameters. `exposeHeaders` may only name response headers the endpoint declares, declared error headers, or framework headers such as `x-request-id`; CORS-safelisted response headers need no declaration. `maxAge` is whole seconds from 0 to 86400.

The framework answers preflight (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) from the declarations of the path, without running a handler, a requirement, or a rate limit: a declared origin and method with only derived or CORS-safelisted request headers answers `204`; anything else, including preflight to an endpoint without a `cors` declaration, answers `403` (`cors_forbidden`) with no CORS allow headers. An explicit `OPTIONS` endpoint still answers actual `OPTIONS` requests, and declaring `cors` on it is rejected.

For the actual request, a declared origin runs the endpoint and the response, success or error, carries `Access-Control-Allow-Origin` (`*` only for a non-credentialed wildcard, otherwise the exact origin), `Access-Control-Allow-Credentials` when declared, `Access-Control-Expose-Headers` when declared, and `Vary: Origin`. A cross-origin `Origin` that is not declared answers the same `403` before the handler runs: the declaration is an allowlist, so a state-changing endpoint does not execute for a browser origin outside it merely because CORS would hide the response. Requests with no `Origin`, and same-origin requests, run as usual without CORS allow headers. An endpoint without `cors` gains no CORS headers; only its preflight is refused.

The dangerous combinations are declaration errors. A CSRF requirement cannot stand beside `cors`, because the generated client does not send the CSRF token cross-origin and the CSRF check rejects cross-site requests. A session requirement beside `cors` requires `credentials: true` with named origins, because otherwise the browser sends no session cookie and every call answers `401`; session cookies are `SameSite=Lax` or `Strict` only, so credentialed session CORS serves same-site cross-origin callers such as a subdomain, and the declaration does not change cookie attributes. `cors` beside `webhook` or a socket output is also rejected. `Origin` is supplied by the browser and is not authentication; a non-browser client can send any `Origin`, so `cors` does not replace auth or CSRF where those are required.

The generated OpenAPI document carries an `x-kamski-cors` extension, the CORS response headers and the `403` on each operation, and a generated `options` operation for preflight when the path declares no explicit `OPTIONS` endpoint. The generated client sends `credentials: "include"` cross-origin when declared and `"omit"` when not; same-origin calls keep the default credentials and the CSRF header.

## Sessions

A session manager can declare a version check that runs on every read: `version.of(data)` extracts the version stored in the session, `version.current(data, ctx)` returns the current version for that session from the app ctx, and the optional `version.refresh(data, ctx)` rebuilds stale session data or answers `null` to revoke it. Without a `refresh`, a stale session is revoked lazily at the next read. Because the check needs the ctx, a versioned manager requires it in `readSession(request, ctx)` and `requireSession(request, ctx, redirectTo)`; a manager without a version declaration takes no ctx. The session requirement passes the dispatch ctx through, so endpoint handlers need no extra wiring.

Passkey registration accepts only the `none` attestation format with an empty attestation statement, which is what the generated registration options request; a credential registered with another format, such as `packed`, is rejected instead of being trusted unverified.

## Store scope

Every store contract carries a `scope` naming how widely its state is shared: `"process"` (one process, such as a memory store), `"host"` (one machine, such as a SQLite file), or `"shared"` (across machines, such as D1, KV, or R2). The scope is declared by the implementation itself — a SQLite store on `:memory:` is `"process"`, on a file `"host"` — and a custom store without one is rejected. A deferred store declares its scope up front, as in `defineDeferredSessionStore(init, { scope: "shared" })`, and the store `init` returns must declare the same scope.

Deferred values bind from the environment explicitly: `bindDeferred(env, [deferredStore, deferredSessions])` binds each enumerated value in order; one left out stays unbound. An empty list, an entry without `bind(env)`, and a duplicate entry are declaration errors; a failed bind names its index, and earlier entries stay bound.

On Cloudflare Workers each isolate would keep its own copy of a `"process"` store, splitting rate limit counters and hiding sessions between isolates. A worker therefore refuses to start when a rate limit, endpoint idempotency, or session store declares `"process"`, naming the user of the store; use a `"shared"` store on Workers, or run a single Node process.

## The site base URL

The `site` declaration in `kamski.config.ts` is the origin the app is served from, such as `https://example.com`. Serving under a path prefix is not supported, so a value with a path, such as `https://example.com/blog`, is rejected when it is declared; declare the origin only. The sitemap, canonical links, Open Graph URLs, and hreflang alternates are built from it, and the same value reaches server code: `createCtx` receives it as `platform.site`.

```ts
// kamski.config.ts
export default defineConfig({
  site: "https://example.com",
  siteOverrideEnv: "SITE_URL",
  title: "My app",
});

// kamski.server.ts
export function createCtx(platform: ServerPlatform<AppEnv>): Omit<AppCtx, "env"> {
  return { site: platform.site };
}
```

`absoluteSiteUrl(site, path)` joins a site-relative path onto the origin. A site value carrying a path prefix is rejected here as well, and when no site is declared it throws instead of returning a relative URL, so a reset link or OAuth redirect URI cannot silently lose its origin. The base URL is never derived from the request `Host` header.

`siteOverrideEnv` names one environment variable that overrides `site` for server code when it is set; its value is likewise an origin without a path prefix. This is how a preview or staging deployment points its reset links and OAuth redirects at itself. The sitemap and canonical links keep using the declared `site`, so a preview deployment does not claim to be the canonical origin.

When the backend is used on its own, the same declaration is resolved where the ctx is built: `resolveSite({ site, siteOverrideEnv }, env)` from `@kamski-js/backend` returns the origin, and `absoluteSiteUrl` joins paths onto it the same way.

## Environment variables and bindings

`defineServer` is the one declaration source for environment variables and platform bindings. Declare env vars with `defineEnv` and bindings with `defineBindings`, and pass both to `defineServer`:

```ts
// kamski.server.ts
const appEnv = defineEnv({
  APP_NAME: envVar.string({ default: "kamski", expose: "client" }),
  APP_SECRET: envVar.secret({
    developmentDefault: "development-secret-value-that-is-long-enough",
    name: "APP_SECRET",
  }),
});
const appBindings = defineBindings({ DB: binding.d1(), PAGE_CACHE: binding.kv() });

export interface AppCtx {
  bindings: ResolvedBindings<typeof appBindings.shape>;
  env: ResolvedEnv<typeof appEnv.shape>;
  site: string | undefined;
}

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings>,
): Omit<AppCtx, "bindings" | "env"> {
  return { site: platform.site };
}

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({
  bindings: appBindings,
  createCtx,
  env: appEnv,
});
```

The framework resolves the declaration before any handler runs and injects the result: `ctx.env` holds only the declared vars, validated and converted by their schemas, and `ctx.bindings` holds the declared bindings, typed by kind and checked for presence and shape at runtime. A missing or invalid value fails startup naming the key, never the value. `createCtx` receives the same resolved values as `platform.env` and `platform.bindings`, plus `platform.production`, `platform.runtime`, and `platform.site`; it must not return `env` or `bindings` itself. App code never reads `process.env` or `import.meta.env`, and the raw platform env is not exposed: the Node and Workers adapters bind the platform env into the declaration, and that is the only way in.

Env vars are private by default. A var reaches browser code only when its declaration says `expose: "client"` (secrets cannot be exposed), and then only through the generated `#kamski/env` accessor: `useClientEnv()` inside components, so server rendering and hydration agree, and `clientEnv` in browser event handlers. Reading a non-public or undeclared key through the accessor is a build error, as is computed access the build cannot check.

Bindings are declared apart from env vars because they are platform objects, not strings. The declaration generates the binding lists in `wrangler.jsonc`; declaring the same binding again under `cloudflare` in `kamski.config.ts` is a build error. Env values are not generated into wrangler `vars`: set them at deploy time (`wrangler secret put` for secrets, the dashboard or `wrangler deploy --var` for plain vars), so no value is committed. On Workers every declared binding must be present. On Node and in tests bindings are not provided unless the caller supplies them, and `ctx.bindings` entries are then `undefined` at runtime even though their types name the declared kind; code that needs a binding on Node declares a Node variant of the store instead.

## Testing the whole app in-process

`createTestApp` from the generated `#kamski/testing` module builds the app from the same declaration as the production entry, without opening a port:

```ts
import { createTestApp } from "#kamski/testing";

const app = await createTestApp({
  clientIp: "203.0.113.10",
  env: { NODE_ENV: "test" },
});
const page = await app.request("/login");
await app.client.request("POST /api/login", {
  body: { email: "admin@console.example", password: "harbor-light" },
});
const me = await app.client.request("GET /api/me");
```

`app.request(...)` runs the production dispatch: pages, middleware, endpoints, static files from the public directory, and the page cache. `app.client` is the generated client connected to an in-memory transport, so serialization, headers, cookies, CSRF, server-sent events, and sockets go through the same shapes as over HTTP; a cookie jar carries the session between calls (`app.cookieValue(name)`, `app.setCookie(...)`, `app.clearCookies()`). `app.ctx` and `app.clientEnv` expose the resolved declaration, and `app.drainAfter()` / `app.drainJobs()` settle background work.

Each instance resolves its own platform from `env` and `bindings` options, so dependency substitution happens by declaring a different composition root or passing different env and bindings, never through a test-only bypass. The page cache is isolated per instance behind its own key prefix, and `now` injects the clock that decides cache expiry. Instances share the app module state, so run them sequentially (the usual test-runner isolation) rather than concurrently in one process.

This layer does not cover browser end-to-end behavior, real network or socket behavior, the Cloudflare or Node adapters themselves, host behavior such as `_redirects` interpretation, or built asset files beyond the public directory. Declared shared stores and supplied bindings keep their own state across instances.

## Pagination

`paginate(items, { page, perPage })` cuts one page out of an in-memory list. Import it from `@kamski-js/frontend` in a page load, from `@kamski-js/backend` in an endpoint handler, or from `@kamski-js/core` in a module shared by both. It returns a `Paginated<T>`: `{ items, page, perPage, total, totalPages }`. Ordering belongs to the caller: filter and sort first, because `paginate` never reorders or mutates its input.

An endpoint declares the same contract with three parts from `@kamski-js/backend`: `paginationQuery({ defaultPerPage, maxPerPage })` spreads the coerced `page` and `perPage` fields into the query schema, `paginatedOutput(itemSchema)` declares the response shape, and `paginateQuery(items, input.query, { defaultPerPage, maxPerPage })` applies the declared defaults (20 per page, at most 100, when omitted).

```ts
import { paginateQuery, paginatedOutput, paginationQuery } from "@kamski-js/backend";

input: { query: v.object({ ...paginationQuery({ defaultPerPage: 20, maxPerPage: 50 }) }) },
output: paginatedOutput(recordOutput),
return paginateQuery(filtered, input.query, { defaultPerPage: 20, maxPerPage: 50 });
```

`page` and `perPage` are positive integers; anything else throws. `totalPages` is `total` divided by `perPage`, rounded up, so an empty list reports `totalPages: 0`. A page past the end answers an empty `items`, echoes the requested `page`, and reports the real `total` and `totalPages`; `paginate` itself neither clamps nor throws there. A page that renders "page 1 of 1" for an empty list floors the displayed count itself.

What a page past the end means is decided by the transport. A static page enumerates only the pages that exist, so its load answers `notFound()` past the end; when the first page is the index route, `extraPageNumbers(totalPages)` lists the remaining page numbers, 2 through `totalPages`, for `getStaticPaths`, and nothing when there is at most one page:

```ts
import { extraPageNumbers } from "@kamski-js/frontend";

getStaticPaths() {
  return extraPageNumbers(totalPages).map((page) => ({ params: { page: String(page) } }));
}
```

A server-rendered page declares its own answer in its load: clamp to the last page, answer `notFound()`, or render the empty page. An endpoint validates `page` and `perPage` in its input schema; a well-formed page past the end answers the empty slice with `total` and `totalPages`. A list backed by a store or database counts the total, fetches the slice, and assembles the same `Paginated<T>` shape. Links and buttons are app markup built from `page` and `totalPages`.

## Password reset, password change, and the mail outbox

Password reset is a pair of endpoint declarations over two store contracts. The framework owns the invariants; the app owns the user model, the password policy, and the mail copy. Password hashing is a declaration:

```ts
// server/passwords.ts
import { definePasswordHasher } from "@kamski-js/auth";

export const passwordHasher = definePasswordHasher({
  algorithm: "pbkdf2-sha256",
  iterations: 100_000,
  saltBytes: 16,
  transport: "workers",
});
```

`hash(password)` stores `pbkdf2-sha256$<iterations>$<salt>$<hash>` with a fresh random salt; `verify(password, stored)` reads the parameters back out of the stored string, so older hashes keep verifying after the declaration changes, and malformed values answer `false`. `verifyDummy(password)` performs the same derivation and always answers `false`, for the unknown-account path. `needsRehash(stored)` answers whether a stored hash is weaker than the declaration (or above the Workers cap under `transport: "workers"`); after a successful `verify` at login, rehash and store when it answers `true`. It never downgrades a stronger hash, except to bring an above-cap hash within the Workers transport.

The default iteration count is 100,000, also the Cloudflare Workers PBKDF2 cap (`WORKERS_PBKDF2_MAX_ITERATIONS`) — one sixth of the 600,000 iterations the OWASP Password Storage Cheat Sheet recommends for PBKDF2-HMAC-SHA256, so a Workers deployment cannot reach the recommended work factor with this hasher. `transport: "workers"` rejects a count above the cap at declaration time, and verifying an above-cap stored hash under it throws naming the cap and the fix. More than 100,000 iterations requires `transport: "node"` — the declaration that this app never runs on Workers; without a transport name it is a declaration error. A derivation the runtime still refuses with `NotSupportedError` is rethrown naming the iteration count and the Workers cap.

```ts
// endpoints/password-reset-request.ts
import { definePasswordResetRequestEndpoint } from "@kamski-js/auth";

export default definePasswordResetRequestEndpoint<AppCtx, User>({
  afterIssue: async (ctx) => {
    await ctx.jobQueue.enqueue("deliverMail", null);
  },
  findUser: (email, ctx) => ctx.users.find((user) => normalizeEmail(user.email) === normalizeEmail(email)),
  mail: (user, link) => ({
    body: `Hello ${user.name}, reset your password: ${link}`,
    html: `<p>Reset your password: <a href="${link}">Reset your password</a></p>`,
    subject: "Reset your password",
  }),
  rateLimits: [
    { limit: 3, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  recipient: (user) => user.email,
  site: (ctx) => ctx.site,
  store: (ctx) => ctx.passwordReset,
  ttlMs: 30 * 60 * 1000,
  userId: (user) => user.id,
});

// endpoints/password-reset-confirm.ts
import { definePasswordResetConfirmEndpoint } from "@kamski-js/auth";

export default definePasswordResetConfirmEndpoint<AppCtx>({
  hashPassword: (password) => passwordHasher.hash(password),
  passwordPolicy: { maxLength: 128, minLength: 8 },
  rateLimits: [
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  store: (ctx) => ctx.passwordReset,
});
```

Both helpers require at least one declared rate limit. The request endpoint counts requests, keyed by the trimmed, lowercased email unless a custom key is declared; the confirm endpoint counts failures, resets the window on success, and never hands the token to a key function. The request endpoint answers `{ ok: true }` for known, unknown, and malformed emails alike, and only a known account produces mail. When `site(ctx)` returns no base URL, every request is refused before the account lookup. The confirm endpoint answers one `400 { error: "invalid_token" }` for unknown, expired, superseded, and reused tokens. The app declares the password policy as `passwordPolicy`; the framework enforces it in the input schema, so a rejected password does not burn the token.

Password change for a signed-in user is the same shape. `definePasswordChangeEndpoint` requires the session and CSRF requirements, verifies the current password through the app, and changes the password through a password change store over the same credential table declaration:

```ts
// endpoints/password-change.ts
import { definePasswordChangeEndpoint } from "@kamski-js/auth";

export default definePasswordChangeEndpoint<AppCtx, SessionData>({
  csrfRequirement,
  hashPassword: (password) => passwordHasher.hash(password),
  onChanged: async (changed, session, ctx) => {
    await ctx.sessions.updateSession(session.id, { ...session.data, version: changed.epoch });
  },
  passwordPolicy: { maxLength: 128, minLength: 8 },
  rateLimits: [
    { key: "session", limit: 5, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  sessionRequirement,
  store: (ctx) => ctx.passwordChange,
  userId: (session) => session.data.userId,
  verifyCurrentPassword: async (userId, password, ctx) => {
    const credential = await ctx.db.credentialFor(userId);
    if (credential === undefined) {
      return (await ctx.verifySeedPassword(userId, password))
        ? { expectedPasswordHash: null }
        : null;
    }
    return (await passwordHasher.verify(password, credential.passwordHash))
      ? { expectedPasswordHash: credential.passwordHash }
      : null;
  },
});
```

`verifyCurrentPassword` answers `null` when the current password does not match, and otherwise names the stored hash the change must still find — or `null` as `expectedPasswordHash` when no credential row exists yet, so an account whose password still lives outside the credential table materializes its row on the first change. The store contract is `changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically` under `atomicity: "transactional"`: one transaction checks the expected hash, writes the new hash, increments the credential epoch, and invalidates the user's unused reset tokens. A current password that does not match and a credential that changed underneath the request answer the same `400 { error: "invalid_current_password" }`. Rate limits are required, count failures, reset on success, and key by the session unless another key is declared. The epoch increment signs out the user's other sessions; the current session stays signed in only when `onChanged` moves it to the new epoch, as above. Registration and email verification stay app code; the credential table is where a created account lands.

The store contract names the atomicity it requires. A password reset store declares `atomicity: "transactional"` and provides `issueReplacingPreviousAndEnqueueingMailAtomically` and `redeemClaimingTokenUpdatingPasswordAndEpochAtomically`; a store that cannot make those steps atomic, including a single-process memory store, is rejected. Issuing invalidates every earlier token for the user, records the new token, and inserts the mail into the outbox in one transaction. Redeeming claims the token, invalidates the user's other tokens, writes the new password hash, and increments the credential epoch in one transaction, so exactly one redemption wins and existing sessions see a stale version. Tokens are 32 bytes from the platform CSPRNG, single-use and expiring, and only their SHA-256 hash is stored. The credential table stays the app's: the store declaration names its table and its user id, password hash, and epoch columns, plus the epoch a credential starts at before its first reset.

The mail outbox is the same contract without the reset. `insertIfAbsent` records a message under a caller-chosen idempotency key; inserting the same key again returns the existing entry. Inserting the outbox row in the same transaction as the business update that caused the mail is the point of the pattern: either both commit or neither does, and a relay delivers the mail afterwards. A store declares `atomicity: "transactional"` or `"single-process"` (the memory store is the single-process one); a store that cannot claim atomically is rejected. A message carries a required text `body` and may add an `html` alternative beside it, as in `multipart/alternative`: the sender receives both, neither is derived from the other, and html-only mail is not accepted. The reset endpoint's `mail` declaration returns the same pair.

Delivery is a relay over a declared policy:

```ts
import { defineMailOutboxPolicy, relayMailOutbox } from "@kamski-js/stores";

export const mailOutboxPolicy = defineMailOutboxPolicy({
  backoffBaseMs: 60_000,
  backoffMaxMs: 3_600_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 60_000,
  maxAttempts: 5,
});

await relayMailOutbox(ctx.mailOutbox, ctx.sendMail, mailOutboxPolicy);
```

The relay claims due entries under a lease; only the lease holder can record the outcome. A failed attempt waits `backoffBaseMs` doubled per attempt, capped at `backoffMaxMs`; a spent budget makes a dead letter, requeueable under the same idempotency key while its body is stored. Delivery is at-least-once, so the sender receives the idempotency key; pass it to the mail provider when it can deduplicate. `bodyRetention` declares the stored body's fate: `"clear-on-terminal"` clears it when sent, dead, or cancelled, `"clear-on-sent"` keeps it on dead letters and cancellations, `"retain"` keeps it always. Mail carrying a secret declares `"clear-on-terminal"`. A relay guard can cancel a claimed entry that a later change has superseded.

A due row whose fields do not match the table schema is quarantined by `claimDue` as a dead letter with the identifying error in `last_error`; the relay delivers the rest of the claim before throwing an error naming each quarantined row, so one poison row does not block later mail. Reading the corrupt row itself still throws until it is fixed or deleted.

SQLite and D1 implementations ship in `@kamski-js/stores/sqlite` and `@kamski-js/stores/d1` as `createSqliteMailOutboxStore`, `createSqlitePasswordResetStore`, `createSqlitePasswordChangeStore`, `createD1MailOutboxStore`, `createD1PasswordResetStore`, and `createD1PasswordChangeStore`. The SQLite stores take a `path` or a shared `driver` from `createSqliteDriver(db, scope)`, which declares whether the wrapped database is in memory (`"process"`) or a file on this machine (`"host"`), so the outbox, the reset tokens, and the app's credential table can live in one database file and one transaction. On D1 each atomic operation is one `batch`, which D1 runs as a single transaction across isolates. The framework tables are `kamski_mail_outbox` and `kamski_password_reset_tokens`, created when absent.

## Background jobs

Each job declares a payload schema and a handler. A job without a payload declares `v.null()`, and `null` is the payload on every transport. The schema describes the wire payload itself, so transform schemas such as `v.coerce` are rejected: the payload is validated when it is enqueued, when a schedule is declared, and again before the handler runs. A payload that fails validation at run time is not retried; it goes to the dead letters, with `onError` reporting it. Payloads cross a queue as JSON within a 131072 byte message limit on both transports, so a payload is null, a boolean, a finite number, a string, an array, or a plain object made of those. Class instances, `Date`, `Map`, file values, circular references, and `undefined` fields are rejected at enqueue time; pass an identifier and load the data in the handler instead. Enqueueing snapshots the payload, and a schedule payload is snapshotted and frozen at declaration time, so later mutation never reaches a handler or a later occurrence.

```ts
import { defineJobs } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export const jobs = defineJobs({
  jobs: {
    sendNotice: {
      handler: async (ctx: AppCtx, payload) => {
        await ctx.sendNotice(payload.noticeId);
      },
      idempotency: {
        onPayloadMismatch: "reject",
        retainCompletedMs: 86_400_000,
        retainPendingMs: 3_600_000,
        scope: "job",
      },
      payload: v.object({ noticeId: v.string({ minLength: 1 }) }),
    },
    tick: { handler: async (ctx: AppCtx) => ctx.tick(), payload: v.null() },
  },
  queue: {
    node: { concurrency: 2, maxPending: 1000, transport: "memory" },
    workers: {
      binding: "JOBS",
      consumer: { batchSize: 10, batchTimeoutMs: 5000, maxConcurrency: 5 },
      transport: "cloudflare",
    },
  },
  schedules: [
    { cron: "0 * * * *", id: "hourly-tick", job: "tick", overlap: "skip", payload: null, timeZone: "UTC" },
  ],
});
```

The framework owns the queue. The `queue` declaration names the transport per runtime: `"memory"` with `concurrency`, `maxPending`, and `deadLetterRetainMs` bounds, `"cloudflare"` with the queue `binding` name and the consumer `batchSize`, `batchTimeoutMs`, `maxConcurrency`, and `deadLetterQueue` settings, or `"custom"` with a `producer` factory that receives `{ binding, ctx, env, jobs }` and returns a queue. The defaults are a memory queue on Node and the Cloudflare binding `"JOBS"` on Workers, so the binding name is declared in exactly one place. `cloudflare.queueBindings` in `kamski.config.ts` declares producer-only bindings that have no consumer; repeating the jobs binding there is a build error. The framework supplies the jobs binding from the platform env itself, so it is not declared in `defineBindings`; a custom producer receives that binding separately, and its `env` holds only the declared env vars and bindings.

The build generates the producer binding and the consumer from the jobs declaration: `max_retries` is the largest declared `maxAttempts` minus one, and the dead letter queue defaults to `<queue>-dlq` (omitted when `deadLetterQueue: false` is declared). The consumer sends the exact original message body to the generated `<binding>_DLQ` binding before acknowledging a final failure; if that send fails, the message is retried instead, and a crash after sending can leave a duplicate copy with the same `id`. Errors are reported through `onError`, correlated by the envelope `id`. The memory transport's `deadLetterRetainMs` declares how long dead letter bodies are kept, from 60000 to 1209600000 milliseconds, defaulting to 345600000 (four days). Cloudflare queue retention is a queue-side setting. Because bodies are preserved for that window, a payload carrying a secret belongs behind an identifier the handler loads, or behind `deadLetterQueue: false` on Cloudflare and a short `deadLetterRetainMs` on the memory transport. When a `*.workers.ts` variant replaces the module that declares the jobs, the triggers and consumer settings are read from the workers bundle.

The generated entry fills the queue into the ctx as `jobQueue` after `createCtx` returns; returning one from `createCtx` is an error. Handlers receive the same ctx (`JobQueueCtx<BaseCtx, Payloads>`) and can enqueue follow-ups through `ctx.jobQueue` (`enqueue` and `delayPolicy` only). Delay policy is declared per queue: memory takes exact milliseconds up to 2147483647, Cloudflare rounds up to whole seconds up to 43200000, and the result reports `effectiveDelayMs`. On Node shutdown the memory queue drains within `drainTimeoutMs`; jobs still pending are dropped with the process.

`createQueueProducer(binding, jobs)` and `createMemoryJobQueue({ ctx, jobs })` serve backend-only use and custom producers. A custom producer returns a `JobProducer` declaring every runtime hook explicitly — `deadLetters`, `drain`, `enqueueOccurrence`, and `pendingCount`, each a function or `null` (the explicit send-only choice) — alongside `enqueue` and `delayPolicy`; omitting a hook or adding an unknown field is a startup error. `wrapJobProducer(producer, { enqueue, delayPolicy })` delegates every hook of an existing producer, overriding only those two. Declaring `enqueueOccurrence: null` makes a scheduled occurrence fall back to a plain enqueue (`scheduleId: null`, `scheduledAt: null`), losing the in-process overlap check; only the `dedupeStore` claim still deduplicates it.

A schedule is declared once, in `defineJobs` `schedules`, with a required `timeZone: "UTC"`: cron always runs in UTC, so a local time is converted in the declaration. The build generates the Cloudflare cron triggers from the schedules; a `cloudflare.crons` declaration in `kamski.config.ts` is rejected. The dialect is five numeric fields (minute, hour, day-of-month, month, day-of-week; 0 and 7 are both Sunday), each taking `*`, a comma list, a range, and a step `*/n` or `a-b/n`. Names, aliases such as `@daily`, the `L`/`W`/`#`/`?` extensions, and a step without a range such as `2/5` are declaration errors. When both day fields are restricted (do not cover every day, however spelled), a day matches when either field matches; the build generates two Cloudflare triggers for such a schedule and only one runs the job on a day matching both, so it fires exactly once with or without a `dedupeStore`.

A cron firing is an occurrence, identified by the schedule identity (the declared `id`, or `<job>:<cron>`; duplicates are a declaration error) and the scheduled time. By default it is enqueued like manual work, so `maxAttempts` and `retryDelayMs` apply, and the handler sees `job.scheduleId` and `job.scheduledAt`. `delivery: "direct"` runs the handler in the tick instead; a direct schedule whose job declares `maxAttempts` other than 1 or a `retryDelayMs` is a declaration error. `overlap: "skip"` drops an occurrence while an earlier one is pending or running (default `"allow"`). On Node, `catchUp: "latest"` fires the most recent missed occurrence once at startup (default `"skip"`); Cloudflare has no catch-up. The same occurrence never runs twice. With a shared `dedupeStore`, deduplication and overlap skipping hold across processes; without one each process fires its own, so the handler must be idempotent, and on Cloudflare overlap skipping is not guaranteed across isolates.

`id` is a correlation id only: it may repeat, and it never deduplicates. Deduplication is declared per job as `idempotency`, and enqueueing such a job must supply `idempotencyKey`; supplying a key to a job that does not declare idempotency is rejected. For a scheduled occurrence of an idempotent job, the occurrence identity is supplied as the key automatically. The declaration states the whole policy: `scope` is `"job"` when the same key on different jobs is distinct, or `"queue"` when the key is shared across jobs; `retainPendingMs` is how long the claim is held while the job is pending, running, or waiting to retry; `retainCompletedMs` is how long it is held after success, with `0` releasing it at completion; and a dead-lettered job releases its key at once. `onPayloadMismatch` decides what a reused key with a different payload does: `"reject"` refuses the enqueue, and `"duplicate"` drops it. The result is discriminated: `{ kind: "enqueued", id, effectiveDelayMs }`, or `{ kind: "duplicate", id, idempotencyKey }` carrying the original job's id.

Cloudflare Queues has no idempotency primitive, so a producer or consumer for jobs that declare idempotency requires a `dedupeStore` in the `defineJobs` declaration and refuses to start without one. `createD1JobDedupeStore` from `@kamski-js/stores/d1` is the durable store for Workers, usually bound from the environment with `defineDeferredJobDedupeStore`; `createMemoryJobDedupeStore` serves tests and single-process use. The memory queue deduplicates within the queue instance. Deduplication is enqueue-side only and does not give exactly-once execution: a lease can expire before a delayed job runs, and a queue can redeliver a message, so the handler itself must still be idempotent. The handler receives the key as `job.idempotencyKey` to use as that basis.

Tests use `createJobsHarness({ jobs, createCtx })` from `@kamski-js/backend/testing` or `@kamski-js/frontend/testing`, which fills `ctx.jobQueue` with a memory queue and returns `{ ctx, queue, drain, deadLetters, pendingCount, fireSchedule, fireCron }`. When the declared Node transport is not `"memory"`, the queue choice is required: `queue: "memory"` for an isolated memory queue, or `queue: "declared"` to run the declared producer through the production runtime (`runtime` and `env` select the transport and bindings); in declared mode, hooks the producer declares `null` throw. `fireSchedule(id, scheduledAt)` and `fireCron(cron, scheduledAt)` fire an occurrence through the production path, including deduplication and overlap policy.

## After the response

Work after a response declares its durability in the call itself. `ctx.afterBestEffort(fn)` is best-effort: the framework runs `fn` after the response is produced, registers it with `waitUntil` on Workers, and tracks it on Node so shutdown drains it within the lifecycle `drainTimeoutMs`. It may be dropped when the process or isolate dies, so work that must happen is a job: `await ctx.jobQueue.enqueue(...)` before answering. There is no `ctx.after` and no durable flag on the best-effort call; the two shapes are the declaration.

The request-scoped fields come from `RequestCtx<BaseCtx>` in the app ctx type, beside `JobQueueCtx`; `createCtx` returns the base ctx without them, and declaring one of the field names in the base ctx is an error. Endpoint handlers, page `load`, and job handlers receive the scoped ctx. A transport that cannot register the task refuses the call instead of floating it: on Workers the generated `fetch` receives the execution context and passes it through, a hand-written entry passes `execution` to `dispatchRequest` or the runtime handler, and static generation has no response to run after. A failure inside the task never changes the response; it goes to the `onAfterError` dispatch hook, which `defineObservability` turns into an `http.after.failed` log record and an `http_after_errors_total` counter, or to the process log when no hook receives it. Tests drain tracked tasks with `drainAfterBestEffort(timeoutMs)` or the test client's `drainAfter()`.

## Observability

`defineObservability({ logger, metrics, tracer })` declares the sinks; any subset works, and a sink may be a function of ctx. Request logs, metrics, and spans carry the declared route pattern as the `route` label, with `unmatched` for requests no route claims, beside `method`, `status`, and the `transport` name (`fetch`, `form`, `page`, `static`, `health`, `socket`, or `job`). The incoming `traceparent` is validated at the edge: a valid one continues the trace, an invalid one is dropped, a new trace starts, and the request span records `traceparentInvalid`. The request span parents the `http.middleware`, `http.handler`, `http.after`, and `job.enqueue` spans; a job run continues the enqueue trace as `job.run`.

Handlers, page `load`, and job handlers log and trace through the scoped ctx: `ctx.log(level, event, fields)` and `ctx.span(name, attributes?, run)` are kamski's own contract, with no OpenTelemetry types in ctx. Logs gain `traceId`, `spanId`, `requestId`, and `route` automatically, and sensitive field names are masked with the same rules as snapshot headers and query keys. Propagation leaves only through the job payload and `ctx.fetch`, which sets `traceparent` on the outbound request; incoming `baggage` is never propagated, the global `fetch` is never patched, and no exporter is bundled — a tracer sink adapts spans to the system of choice.

## Plugins

A plugin is declared in `kamski.config.ts` with a name and one module reference for each realm it joins. The build realm writes files into the output directory after rendering, the server realm contributes middleware and dispatch hooks, and the vite realm contributes Vite plugins to the client and server bundles. The prepare realm generates declared files inside the app root before the app is scanned, for tools that run outside Vite and write files the build then reads.

```ts
// kamski.config.ts
export default defineConfig({
  plugins: [
    definePlugin({
      name: "tailwind",
      prepare: { export: "tailwindPrepare", module: "./lib/prepare.ts" },
    }),
  ],
  requiredAssets: ["style.css"],
  title: "My app",
});

// lib/prepare.ts
export const tailwindPrepare = definePreparePlugin({
  inputs: ["styles/**/*.css", "routes/**/*.tsx", "islands/**/*.tsx"],
  outputs: ["public/style.css"],
  generate: async ({ root }) => {
    await execFileAsync(join(root, "node_modules/@tailwindcss/cli/dist/index.mjs"), [
      "-i",
      "styles/input.css",
      "-o",
      "public/style.css",
    ], { cwd: root });
  },
});
```

Prepare plugins run serially in declaration order, before the app is scanned, on every build; after each runs, every declared output (a relative path inside the app root, distinct per plugin) must exist. In dev they also rerun when an input glob (`*`, `?`, `**` as a whole segment), the module, or the config changes, or an output is missing. `requiredAssets` declares that a generated asset must be present and non-empty in `public/`; without a prepare plugin it checks existence only, so the prepare declaration is what keeps the file fresh.

## Content

Collections are declared in `kamski.content.ts`. Each collection declares where its entries are embedded: `runtime: "build"` or `runtime: "server"`.

```ts
import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections } from "@kamski-js/content";

export default defineCollections({
  guides: defineCollection({
    type: "content",
    trust: "author",
    runtime: "build",
    dir: "content/guides",
    schema: v.object({ title: v.string() }),
  }),
  products: defineCollection({
    type: "data",
    runtime: "server",
    dir: "content/products",
    schema: v.object({ name: v.string(), price: v.number({ int: true, min: 0 }) }),
  }),
});
```

A `"build"` collection is embedded only while building and stays out of the server and Workers bundles; reading it at request time fails naming the declaration, in dev as in production. A `"server"` collection is embedded in the server bundle for request-time access. The declaration is the whole decision; it is not inferred from the module graph.

Entries are read through the generated `#kamski/content` module (`getCollection`, `getEntry`, `resolveReference`, `searchCollection`), which embeds every entry it serves and so is not a browser module: importing it from an island or a browser-rendered page fails the build. Islands receive entries through page props or an endpoint (`#kamski/client`); type-only imports remain available.

A markdown entry stores its `body` once; `html` is rendered on first access and cached, and declared search fields search the stored body. A `"server"` markdown collection puts the renderer in the server bundle; a `"build"` one adds neither entries nor renderer to the deployed bundle. Markdown is author-trusted: collections declare `trust: "author"`, pages `trust: author` in frontmatter. Rendering user-generated markdown is out of scope — the renderer's limited HTML stripping is not a sanitizer guarantee; put a dedicated sanitizer in front, or render submissions as text.

Components embed in markdown through static directives, declared in `kamski.markdown.ts` (the `markdownFile` config key) with `defineDirectives`: each name maps to a component, a `v.object` props schema, and `escape: "text"`. A container directive `:::callout{kind="note" title="Hi"}` renders its children as markdown and passes them to the component as `childrenHtml`; a leaf `::divider{label="x"}` has no children. Prop values are strings, so `v.coerce` and the rest of the schema vocabulary decide conversion, required fields, and defaults. An unknown name, an undeclared prop, or props that fail the schema fail the build in collection bodies and markdown pages alike; there is no fallback HTML, and `::island` is not a directive — islands embed from page components. Prop strings are text, never HTML: the component renders them as text or attribute values, where they are escaped. Inline directives and MDX are not supported; a `.mdx` page fails the build.

Embedded content grows linearly with entry count and size, across every locale. The build warns in its notes when `"server"` collections embed more than 512 KiB of content, naming the largest collection, and when the server or Workers bundle passes 1 MiB. `kamski analyze` reports the client bundle per file together with the server, Workers, and generated content sizes. Collections read only at build time belong in `"build"` at any scale; `"server"` collections suit request-time search and lookup over a bounded set, and a collection that outgrows that belongs in a store or database behind an endpoint.

## Images

Images under `images/` (the directory `imagesDir` declares) are converted during the build into responsive variants at the widths `images.widths` declares, in the formats `images.formats` declares plus the source format, at `images.quality`. The default transformer from `@kamski-js/images` performs the conversion through sharp, an optional dependency of that package: an app that declares its own transformer does not need it, and a missing sharp is a build error naming the install or the `images.transformer` declaration that replaces it. Decoding applies EXIF orientation to the pixels and then drops EXIF and ICC metadata, so a phone photo that relies on the orientation flag comes out upright, and data that is not the format its path declares is rejected. Every variant, including the one at the source size in the source format, is re-encoded from the decoded pixels at the declared quality, so EXIF (including GPS), ICC, XMP, and other source metadata do not carry over, and animation, 16-bit depth, HDR gain maps, and similar source features are not preserved. An image that must be served byte for byte as authored belongs in `public/` instead of `images/`. The declared quality reaches the JPEG (mozjpeg), WebP, and AVIF encoders as their quality value; PNG is lossless and ignores it. Encoded bytes are not promised identical across sharp versions or platforms, which is why the variant cache key carries a version that changes when the default transformer changes.

An application declares its own transformer as a module path in `kamski.config.ts`:

```ts
import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  images: { transformer: "./lib/image-transformer.ts", widths: [320, 640, 960], quality: 80 },
});
```

The module exports the transformer as a named `transformer` export or as the default export. A transformer is an object with three async functions: `decode(data, format)` returns the decoded image (`{ data, width, height }` with RGBA pixels) with EXIF orientation already applied, so `width` and `height` are the display dimensions; `resize(image, targetWidth)` returns the image scaled to that width; and `encode(image, format, quality)` returns the encoded bytes. Delegating the parts that stay default is ordinary:

```ts
import { defaultImageTransformer, type ImageTransformer } from "@kamski-js/images";

export const transformer: ImageTransformer = {
  decode: (data, format) => defaultImageTransformer.decode(data, format),
  resize: async (image, targetWidth) => resizeByBoxAverage(image, targetWidth),
  encode: (image, format, quality) => defaultImageTransformer.encode(image, format, quality),
};
```

With more than one image, conversion runs in parallel worker threads, up to eight; a single image converts in the main thread. The transformer module is imported per worker, so it keeps state per worker, avoids main-thread-only APIs and single-instance singletons, and is deterministic — the same output for the same input in any thread, without timestamps or randomness. A module that fails to load in a worker fails the build naming `images.transformer`.

Generated variants are cached under `node_modules/.cache/kamski/images` when the application has `node_modules`. The cache key covers the source image, the declared widths, formats and quality, and the transformer — for a custom transformer, a hash of its module and every file it reaches through relative imports, so editing any of them regenerates the variants. Relative imports must resolve to a file and dynamic imports must use a string literal specifier. Bare specifiers are recorded by name only, so after upgrading a package the transformer imports, clear the cache directory.

An image can be declared remote instead of placed under `images/`: `images.remote` maps the image path to an https URL, as in `images: { remote: { "cover.png": "https://example.com/cover.png" } }`, and the build fetches it and generates the same variants and manifest entry as a local image. The URL must use https and carry no credentials or fragment, and a remote name that also exists as a local image is an error. A fetch that fails, redirects away from https, or answers with an empty or oversized body fails the build with an error naming the declared image. The cache key hashes the fetched bytes, so changed upstream bytes regenerate the variants on the next build.

## Styles

CSS imported from pages, layouts, and islands, including CSS Modules, is collected into one stylesheet linked from every document: the server bundle's CSS first, the client bundle's second, in both build and dev, dropping empty and wholly repeated files. A rule imported by both a page and an island appears twice, and the client copy wins a cascade tie against a server-only rule between the copies. A stylesheet generated into `public/` is a separate link the app places itself. Because every collected rule is served from the app's own origin as a stylesheet, an app using these approaches can declare a strict `style-src 'self'` in `csp.directives` without `'unsafe-inline'`, as long as its own markup carries no inline `style` attributes. Tools that transform styles through Vite, such as vanilla-extract and StyleX, are declared as Vite plugins in `kamski.config.ts`. Tools that generate a stylesheet externally, such as Tailwind CSS and Panda CSS, are declared as prepare plugins (see [Plugins](#plugins)): the generator writes into `public/`, and `requiredAssets` declares that the file must be there.

## Command line

`kamski build` prints counts, bundle sizes, and grouped build notes; `--verbose` lists every written file, endpoint, and skipped route, and `--json` prints only the machine-readable report (`version: 1`) for scripts and CI. `kamski analyze` reports bundle and generated content sizes and can enforce a client gzip budget with `--budget`.

## Examples

The [`dogfooding/`](dogfooding/) directory contains working sample applications — a bilingual article site, a product catalog, a shop, a live board, a photo submission app, an admin console, a library, and a community hall booking app — plus interop applications combining kamski with Hono, Astro, Tailwind CSS, CSS Modules with vanilla-extract, Panda CSS, and StyleX, and external OpenAPI type generation.

## Packages

| Package | Purpose |
| --- | --- |
| `@kamski-js/cli` | The `kamski` command, new-app creation, build, and development server |
| `@kamski-js/frontend` | Pages, islands, navigation, rendering, and the generated client |
| `@kamski-js/backend` | Endpoint declarations, request handling, SSE, WebSockets, and OpenAPI |
| `@kamski-js/auth` | Sessions, CSRF protection, password reset and change endpoints, and authentication |
| `@kamski-js/content` | Content collections and search |
| `@kamski-js/i18n` | Locales, messages, and formatting |
| `@kamski-js/images` | Image conversion and responsive image generation |
| `@kamski-js/stores` | Session, page-cache, rate-limit, mail outbox, password reset and change, and object stores |
| `@kamski-js/validation` | Schema declaration and validation |
| `@kamski-js/core` | Shared runtime code |

## License

MIT. See [LICENSE](LICENSE).
