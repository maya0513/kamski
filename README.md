# kamski

English | [日本語](README.ja.md)

kamski is a full-stack web framework built around declarations. Pages declare how they render and how navigation reaches them, and APIs declare their input, output, and authentication. The frontend and backend work together in one app, and each side also works on its own.

kamski is pre-1.0 software under active development.

## Features

- **Pages** — JSX pages with Preact, rendered at build time, per request on the server, or in the browser. JavaScript is sent only for islands and browser-rendered pages.
- **Navigation** — Document loads, HTML swap navigation, and SPA transitions, declared per page.
- **Endpoints** — Backend APIs declared with validated input and output, explicit authentication, a generated typed client, generated forms, and OpenAPI generation.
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

A route segment in brackets binds one path segment, as in `routes/articles/[slug].tsx`. A rest segment binds the remaining segments as an array, as in `routes/browse/[...path].tsx` for a hierarchy of unbounded depth: `load` receives `params.path` as a `string[]`, empty when no segment remains, and each element is one decoded segment, so a segment containing an encoded slash stays one element (`["a/b"]`, distinct from `["a", "b"]`). A static page enumerates each concrete hierarchy level in `getStaticPaths` as the same array; enumerated elements are single safe segments, so a static page cannot declare an element containing `/`, while a runtime route can receive one. In a page cache tag template, a rest placeholder such as `{path}` expands to the segments joined with `/`.

Interactive parts of a page are islands in an islands architecture. Each island declares when it hydrates.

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

Mutations require JavaScript. Generated forms and islands call endpoints from the browser with the generated client, and there is no no-JavaScript form-post fallback: with JavaScript disabled, static and server-rendered pages still read and ordinary links still navigate, but signing in, submitting a generated form, and every other state-changing action does not run. Spread the generated form attributes onto the form element, `<form {...formControls.attrs} ref={formRef}>` or `attrs(params)` for an endpoint with path params, so a submit before hydration or without JavaScript posts to the endpoint instead of putting field values in the URL; a JSON endpoint answers that form post with `415` and the mutation does not run. An app that must accept a mutation without JavaScript declares that path itself outside the generated form and island machinery.

## An endpoint

Each API endpoint declares its method, path, input, output, and authentication. The typed client is generated from the same declaration. Endpoints are discovered by scanning the `.ts` modules in the endpoints directory (`endpoints` by default). A declaration elsewhere must be imported and re-exported from a module there; a declaration that discovery cannot reach is a build error instead of silently going unregistered.

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

An endpoint path binds params the same way. A single segment is declared with a string-like schema and a rest segment with an array of segment schemas: `path: "/files/[...path]"` declares `input: { params: v.object({ path: v.array(v.string()) }) }`, the handler receives `input.params.path` as a `string[]`, and the generated client takes `params: { path: ["a", "b"] }`, percent-encoding each element and omitting the segment for an empty array. The generated OpenAPI document writes the path as `/files/{path}` with an array parameter marked `x-kamski-rest`.

An endpoint declares any of `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`, `PATCH`, and `DELETE`. An endpoint that answers without a body declares `output: noContent()` instead of a schema: the handler returns nothing, or `withResponse(undefined, { headers })` when the answer carries declared headers, and the response is `204` with no body and no content type. A `HEAD` endpoint declares `noContent()` too and answers `200`; a body output on `HEAD` and the status `205` are declaration errors. Optimistic concurrency control stays app code: the app owns the version field, returns it in the body and as an `etag` response header declared in `responseHeaders` and supplied with `withResponse`, and declares `if-match` as an optional `input.headers` field so the handler itself answers `428` when the tag is missing and `412` when it is stale, both as declared error responses carrying the current `etag`. The framework has no version column or precondition primitive to declare. The generated client sends declared headers with the call and returns `{ body, headers }`, where `headers` carries only the declared response headers under lowercased names: a `required: true` header is typed `string`, the rest `string | undefined`, so client code passes `headers.etag` straight into the next `If-Match`, and a `204` delete answers `body: undefined` beside that same `etag`. A declared error carries its declared headers on the thrown `DeclaredApiError`, so a `412` hands the current tag back as `error.headers.etag`. A header declaration shared between endpoints keeps its literal types with `as const`; that is what lets `required: true` narrow the client header to `string`. Response headers are not readable through `subscribe()` or `socket()`: an SSE or socket endpoint may declare them for the wire, but those client calls expose events and messages only.

`v.email()` validates an email address and nothing else: it does not trim, lowercase, or convert internationalized domains, and the value passes through unchanged, so normalization stays an explicit step in app code. The format reaches the generated OpenAPI document as `format: "email"` and the generated form field binding as `type: "email"`, ready for `<input type={fields.email.type}>`. Where a malformed address and an unknown account must answer identically, as in a password reset request, declare a bounded string instead and answer uniformly from the handler; `v.email()` would separate the two cases with a validation error.

`v.date()` validates a calendar date in `YYYY-MM-DD` form, leap-year rules included, so a well-shaped but nonexistent date such as `2027-02-29` is rejected, and so is year `0000`, which the `YYYY` form does not name a calendar year with; the value passes through unchanged as a string. No minimum or maximum date is declared: bounds belong to the app schema or handler that knows them. The format reaches the generated OpenAPI document as `format: "date"` and the generated form field binding as `type: "date"`, ready for `<input type={fields.date.type}>`.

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

Every declared limit is checked on every request. A limit counting `requests` consumes even when another limit denies the request; a limit counting `failures` records a failure only when the handler answers a declared error, never when the gate itself denies, and `resetOnSuccess` clears only the limits that declare it. A denied request answers `429` with `retry-after` set to the longest wait among the denying limits. Declaring the same key twice creates two independent buckets. IP keys aggregate IPv6 addresses by their `/64` prefix.

A `key: "ip"` limit must declare `onMissingIp`: `"reject"` refuses a request whose client IP is unknown with `429`, and `"shared"` counts such requests in one shared bucket. There is no option to skip the limit. A custom key function receives `info.clientIp` as `string | undefined` and decides itself what an unknown IP means. The transport supplies the client IP: Node from the socket peer, Workers from the declared `trustedClientIpHeader`, and a custom adapter by calling `setClientIp`. A worker refuses to start when an endpoint rejects unknown IPs but no `trustedClientIpHeader` is declared, so the misconfiguration surfaces at startup instead of at the first request. Forwarding headers are otherwise ignored.

## Endpoint idempotency

An endpoint that must not run twice for one logical operation, such as placing an order, declares `idempotency`. The declaration states the whole policy: which authenticated principal the key is scoped to, how long a claim is held while the handler runs and after it completes, the largest response that is stored for replay, and the store that holds the claims.

```ts
idempotency: {
  maxStoredResponseBytes: 65_536,
  principal: (_input, _ctx, [session]) => session.data.userId,
  retainCompletedMs: 86_400_000,
  retainPendingMs: 60_000,
  store: (ctx) => ctx.idempotencyStore,
},
```

The client sends the key as the `Idempotency-Key` header, one key per logical operation. The generated client generates a fresh key for each `request()` call to a declared endpoint, and the caller supplies `idempotencyKey` explicitly when a retry of the same operation must reuse the key, for example a checkout form that keeps one key while the cart is unchanged. A declared endpoint refuses a request without a key with `400` (`idempotency_key_required`) and a malformed key with `400` (`idempotency_key_invalid`); a key is 1 to 512 visible ASCII characters. Sending a key to an endpoint that does not declare idempotency is also a `400` (`idempotency_key_not_declared`), so a key never implies a guarantee the endpoint did not declare; an endpoint that declares `idempotency-key` in its own `input.headers` handles the header itself instead.

Keys are scoped to the endpoint and to the principal the declaration returns, so the same key from two users names two operations. The principal comes from the authenticated requirements, as in the example; on a public endpoint it can only come from the input, and then it partitions keys without authenticating anyone. The first request with a key claims it and runs the handler. A repeat with the same key and the same validated input replays the stored response, including a declared error response, with an `idempotency-replayed: true` header, and the handler does not run again. The same key with a different input answers `422` (`idempotency_key_reused`), and a repeat while the first request is still running answers `409` (`idempotency_in_progress`): retry the same request with the same key after a wait. Authentication and input validation run before the claim, so their failures never hold a key, and a rate limit denial is not stored, so the same key can be retried once the limit allows. These three answers are part of the endpoint's typed errors and of the generated OpenAPI document, which also carries the required header parameter and the `x-kamski-idempotency` policy extension. A handler failure that is not a declared error response releases the claim, so a retry executes again.

`retainPendingMs` bounds how long a running claim blocks duplicates, `retainCompletedMs` bounds how long the completed response replays (`0` keeps only the concurrent guard), and `maxStoredResponseBytes` bounds the stored response; a larger response is returned but not stored, so a repeat executes again. The store bounds its entry count with `maxEntries`, evicting the entries closest to expiry first. `createMemoryEndpointIdempotencyStore` serves tests and single-process use, `createSqliteEndpointIdempotencyStore` from `@kamski-js/stores/sqlite` serves Node, and `createD1EndpointIdempotencyStore` from `@kamski-js/stores/d1` serves Workers, usually bound from the environment with `defineDeferredEndpointIdempotencyStore`. The declaration is rejected at declaration time where replay cannot be honest: safe methods, raw, CSV, SSE, and socket outputs, and multipart bodies.

The guarantee is exactly as wide as the store's declared scope, and it is not exactly-once execution. The pending retention is a lease: a handler that runs longer than `retainPendingMs` lets a duplicate claim the key and execute concurrently, so declare a pending retention longer than the handler can run. Replay ends early when the completed retention expires, when the entry cap evicts the entry, when the response exceeds `maxStoredResponseBytes`, or when recording the completion in the store fails after the handler ran; in that last case the response is still returned and the failure is reported through `onError`. A claim that cannot be recorded refuses the request with `500` and the handler does not run, so the endpoint never executes unguarded. Side effects the handler already performed are never rolled back by a replay: the declaration deduplicates requests, and the handler's own writes still need their usual transactional care.

## Signed webhooks

A provider delivery that is authenticated by a signature over the raw body declares `webhook`. The payload schema stays in `input.body`; the seam declares the media type, the signature header, and the verification the app owns, because the signature scheme differs per provider:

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

The framework owns the order: it reads the raw bytes under the same `maxBodyBytes` cap as every other body, calls `verify` with the exact bytes, the signature header value, a copy of the headers, and the ctx, and only then parses and validates the body into `input.body` and runs the handler. `verify` returning anything but `true`, throwing, or a missing or empty signature header all answer the same `400` (`webhook_signature_invalid`) without running the handler, so the response does not separate a missing signature from a malformed or mismatched one; a thrown verification error is still reported through `onError`. A body over the cap answers `413` before verification, and a media type other than the declared one answers `415` after a valid signature. The declared media type is `application/json`, a `+json` media type, `application/x-www-form-urlencoded` (where `v.coerce` and array fields work as they do in a multipart body), or `text/plain`.

The signature is the authentication, so a webhook endpoint declares `auth: "public"` and no session or CSRF requirement stands in for it; that combination, a safe method, a multipart body, a streamed or CSV output, and declaring the signature header again in `input.headers` are rejected at declaration time. `idempotency` cannot be declared beside `webhook`, because the provider does not send an `Idempotency-Key`; deduplicate deliveries on the provider event identity or on the state transition itself, as the shop example does when a repeated payment delivery finds the order already paid. Rate limits still apply, after verification and validation, so they bound the handler and not the verification work. The generated OpenAPI document carries the required signature header parameter, an `apiKey` security scheme for it, the declared request media type, the uniform `400`, and the `x-kamski-webhook` extension. The generated client marks the endpoint and refuses to call it or build a form for it, because the signing secret belongs on the server.


## CORS

Cross-origin browser use is declared per endpoint with `cors`. The declaration names the origins and the response policy; the allowed methods and request headers are derived from the endpoint declarations, never declared again:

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

`origins` is a non-empty list of serialized `http` or `https` origins (scheme, host, and a non-default port when needed, with no path), or exactly `["*"]`. `credentials: true` beside `["*"]` is rejected at declaration time, as are unknown fields such as `allowMethods` or `allowHeaders`: the framework derives `Access-Control-Allow-Methods` from the methods of the same path whose CORS declaration allows the origin, and `Access-Control-Allow-Headers` from the body `content-type`, the declared `input.headers`, the `idempotency-key` header when idempotency is declared, and requirement header parameters. `exposeHeaders` may only name response headers the endpoint declares, declared error headers, or framework headers such as `x-request-id`; CORS-safelisted response headers need no declaration. `maxAge` is whole seconds from 0 to 86400.

The framework answers preflight (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) from the declarations of the path without running a handler, a requirement, or a rate limit: a declared origin, method, and only derived or CORS-safelisted request headers answer `204` with the derived allow headers and methods, the declared credentials and `maxAge`, and `Vary: Origin, Access-Control-Request-Method, Access-Control-Request-Headers`; anything else, including preflight to an endpoint without a `cors` declaration, answers `403` (`cors_forbidden`) with no CORS allow headers. An explicit `OPTIONS` endpoint still answers actual `OPTIONS` requests, and declaring `cors` on it is rejected because the framework owns preflight.

For the actual request, a declared origin runs the endpoint and the response, success or error, carries `Access-Control-Allow-Origin` (`*` only for a non-credentialed wildcard, otherwise the exact origin), `Access-Control-Allow-Credentials` when declared, `Access-Control-Expose-Headers` when declared, and `Vary: Origin`. A cross-origin `Origin` that is not declared answers the same `403` (`cors_forbidden`) before the handler runs: the declaration is an allowlist, so a state-changing endpoint does not execute for a browser origin outside it merely because CORS would hide the response. Requests with no `Origin`, and same-origin requests, run as usual without CORS allow headers, so the generated client and islands on the same origin keep working. An endpoint without `cors` keeps the previous behavior for actual requests and gains no CORS headers; only its preflight is refused.

The dangerous combinations are declaration-time errors. A CSRF requirement cannot stand beside `cors`, because the generated client does not send the CSRF token cross-origin and the CSRF check rejects cross-site requests, so every cross-origin call would fail. A session requirement beside `cors` requires `credentials: true` with named origins, because otherwise the browser sends no session cookie and every call answers `401`; session cookies are `SameSite=Lax` or `Strict` only, so credentialed session CORS serves same-site cross-origin callers such as a subdomain, and the declaration does not change cookie attributes. `cors` beside `webhook` or a socket output is also rejected: a signed provider delivery is not a browser request, and a WebSocket upgrade is not a CORS request. `Origin` is supplied by the browser and is not authentication; a non-browser client can send any `Origin`, so `cors` does not replace auth or CSRF where those are required.

The generated OpenAPI document carries an `x-kamski-cors` extension with the declaration and the derived methods and headers, the CORS response headers and the `403` on each operation, and a generated `options` operation for preflight when the path declares no explicit `OPTIONS` endpoint. The generated client carries the declared credentials mode: cross-origin `request()` calls send `credentials: "include"` when declared and `"omit"` when not, credentialed cross-origin `subscribe()` opens the event stream with credentials, and same-origin calls keep the default credentials and the CSRF header.

## Sessions

A session manager can declare a version check that runs on every read: `version.of(data)` extracts the version stored in the session, `version.current(data, ctx)` returns the current version for that session from the app ctx, and the optional `version.refresh(data, ctx)` rebuilds stale session data or answers `null` to revoke it. When no `refresh` is declared, a stale session is revoked lazily at the next read. Because the check needs the ctx, a versioned manager requires it in `readSession(request, ctx)` and `requireSession(request, ctx, redirectTo)`; a manager without a version declaration takes no ctx. The session requirement passes the dispatch ctx through, so endpoint handlers need no extra wiring. Passkey registration accepts only the `none` attestation format with an empty attestation statement, which is what the generated registration options request; the framework does not verify attestation statements, so a credential registered with another format, such as `packed`, is rejected instead of being trusted unverified.

## Store scope

Every store contract — session, rate limit, endpoint idempotency, page cache, auth state, mail outbox, password reset, password change, object, and job dedupe — carries a `scope` declaration naming how widely its state is shared: `"process"` for state inside one process, such as a memory store; `"host"` for state on one machine, such as a SQLite file or a file object store; and `"shared"` for state shared across machines, such as D1, KV, or R2. The scope is a property of the implementation, declared by the store itself, not an option the app picks: a SQLite store opened on `:memory:` declares `"process"`, the same store on a file declares `"host"`, and a custom store without a scope declaration is rejected where the framework receives it. A deferred store declares its scope up front, as in `defineDeferredSessionStore(init, { scope: "shared" })`, and the store `init` returns must declare the same scope. Deferred values bind from the environment explicitly: `bindDeferred(env, [deferredStore, deferredSessions])` binds each enumerated deferred value, including deferred store and session wrappers, in the listed order. The enumeration is the whole declaration — there is no global registry and nothing registers itself for binding, so a deferred value left out of the list stays unbound. An empty list, an entry without `bind(env)`, and the same value listed twice are declaration errors; when one entry fails to bind, the error names its index and the entries before it stay bound.

The declaration exists so a store cannot silently weaken a guarantee when the deployment changes. On Cloudflare Workers each isolate would keep its own copy of a `"process"` store, so a rate limit counter would split per isolate and a session written by one isolate would be invisible to another. A worker therefore refuses to start when a rate limit, endpoint idempotency, or session store declares `"process"`, naming the endpoint or session manager that uses it; use a `"shared"` store on Workers, such as the D1 implementation, or run the app as a single Node process.

## The site base URL

The `site` declaration in `kamski.config.ts` is the origin the app is served from, such as `https://example.com`. Serving under a path prefix is not supported, so a value with a path, such as `https://example.com/blog`, is rejected when it is declared; declare the origin only. The sitemap, canonical links, Open Graph URLs, and hreflang alternates are built from it, and the same value reaches server code: `createCtx` receives it as `server.site` in its second argument, so the app can carry it in its ctx.

```ts
// kamski.config.ts
export default defineConfig({
  site: "https://example.com",
  siteOverrideEnv: "SITE_URL",
  title: "My app",
});

// kamski.server.ts
export function createCtx(_env: unknown, server?: ServerContext): AppCtx {
  return { site: server?.site };
}
```

`absoluteSiteUrl(site, path)` joins a site-relative path onto the origin: `absoluteSiteUrl("https://example.com", "/reset-password")` is `https://example.com/reset-password`. A site value carrying a path prefix is rejected here as well. When no site is declared, it throws instead of returning a relative URL, so a password reset link or an OAuth redirect URI cannot silently lose its origin. The framework never derives the base URL from the request `Host` header.

`siteOverrideEnv` names one environment variable that overrides `site` for server code when it is set, and its value is likewise an origin without a path prefix, which is how a preview or staging deployment points its reset links and OAuth redirects at itself. The priority is exactly that: the named variable when set, otherwise the declared `site`. Nothing else is consulted. The sitemap and canonical links keep using the declared `site`, so a preview deployment does not claim to be the canonical origin.

When the backend is used on its own, the same declaration is resolved where the ctx is built: `resolveSite({ site, siteOverrideEnv }, env)` from `@kamski-js/backend` returns the origin, and `absoluteSiteUrl` joins paths onto it the same way.

## Pagination

`paginate(items, { page, perPage })` cuts one page out of an in-memory list. Import it from `@kamski-js/frontend` in a page load, from `@kamski-js/backend` in an endpoint handler, or from `@kamski-js/core` in a module shared by both. It returns a `Paginated<T>`: `{ items, page, perPage, total, totalPages }`. Ordering belongs to the caller: filter and sort first, then paginate, because `paginate` never reorders its input and does not mutate it.

An endpoint declares the same contract with three parts from `@kamski-js/backend`: `paginationQuery({ defaultPerPage, maxPerPage })` spreads the coerced `page` and `perPage` fields into the query schema, `paginatedOutput(itemSchema)` declares the response shape, and `paginateQuery(items, input.query, { defaultPerPage, maxPerPage })` applies the declared defaults. The defaults are 20 per page and at most 100 when the declaration omits them.

```ts
import { paginateQuery, paginatedOutput, paginationQuery } from "@kamski-js/backend";

input: { query: v.object({ ...paginationQuery({ defaultPerPage: 20, maxPerPage: 50 }) }) },
output: paginatedOutput(recordOutput),
return paginateQuery(filtered, input.query, { defaultPerPage: 20, maxPerPage: 50 });
```

The semantics are fixed. `page` and `perPage` are positive integers, and anything else throws. `total` is the count of the whole list and `totalPages` is `total` divided by `perPage`, rounded up, so an empty list reports `totalPages: 0`, not 1. A page past the end answers an empty `items`, echoes the requested `page`, and reports the real `total` and `totalPages`: `paginate` itself neither clamps nor throws for a page past the end. A page that renders "page 1 of 1" for an empty list floors the displayed count itself; the data still reports 0.

What a page past the end means is decided by the transport, not by `paginate`. A static page enumerates only the pages that exist, so a page past the end is never generated and its load answers `notFound()`. When the first page is the index route, `extraPageNumbers(totalPages)` lists the remaining page numbers, 2 through `totalPages`, for `getStaticPaths`, and lists nothing when there is at most one page:

```ts
import { extraPageNumbers } from "@kamski-js/frontend";

getStaticPaths() {
  return extraPageNumbers(totalPages).map((page) => ({ params: { page: String(page) } }));
}
```

A server-rendered page declares its own answer in its load: clamp to the last page by paginating again at `totalPages`, answer `notFound()`, or render the empty page. An endpoint validates `page` and `perPage` in its input schema, so a malformed or out-of-bounds value is a validation error before the handler runs, while a well-formed page past the end answers the empty slice with `total` and `totalPages`, which is what a client needs to recover; an endpoint that prefers an error there declares one and answers it from the handler.

The contract is a total and a slice. A list backed by a store or database counts the total and fetches the slice, for example with a limit and an offset, and assembles the same `Paginated<T>` shape; `paginate` is the in-memory form of that contract, for content collections and filtered arrays. kamski does not ship a pagination UI component: the links and buttons are app markup built from `page` and `totalPages`.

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

`passwordHasher.hash(password)` stores `pbkdf2-sha256$<iterations>$<salt>$<hash>` with a fresh random salt; `passwordHasher.verify(password, stored)` reads the parameters back out of the stored string, so hashes written under older parameters keep verifying after the declaration changes, and malformed stored values answer `false` instead of throwing. `passwordHasher.verifyDummy(password)` performs the same derivation and always answers `false`, for the unknown-account path that must cost the same as a real verification. `passwordHasher.needsRehash(stored)` answers whether a stored hash is weaker than the declaration — fewer iterations, a shorter salt, or a shorter hash than declared, a stored value outside the current format, or, under `transport: "workers"`, an iteration count above the Workers cap — so raising the declared iterations actually rotates stored hashes: after a successful `verify` at login, hash the password again and store the result when `needsRehash` answers `true`. A stored hash stronger than the declaration answers `false`; the signal never downgrades a hash except to bring an above-cap hash within the declared Workers transport. The default iteration count is 100,000, which is also the Cloudflare Workers PBKDF2 cap (`WORKERS_PBKDF2_MAX_ITERATIONS`). That cap is one sixth of the 600,000 iterations the OWASP Password Storage Cheat Sheet recommends for PBKDF2-HMAC-SHA256, so a Workers deployment cannot reach the recommended work factor with this hasher; the declaration makes that trade-off explicit instead of hiding it, and a Node-only app that needs the recommended count declares `transport: "node"` with at least 600,000 iterations. The declaration names the transport the cap applies to: `transport: "workers"` rejects an iteration count above 100,000 at declaration time, and verifying a stored hash above the cap under that declaration throws an error naming the cap and the rehash or reset that fixes it, instead of surfacing the runtime `NotSupportedError`. Declaring more than 100,000 iterations requires naming `transport: "node"`, the declaration that this app never runs on Workers; without a transport name, an iteration count above the cap is a declaration error. A derivation the runtime still refuses with `NotSupportedError`, for example a Node-declared hasher or a stored hash above the cap reaching Workers, is rethrown naming the iteration count and the Workers cap.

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

Both helpers require at least one declared rate limit. The request endpoint counts requests, keyed by the trimmed, lowercased email unless a custom key is declared; the confirm endpoint counts failures, resets the window on success, and never hands the token to a key function. The request endpoint answers `{ ok: true }` for known, unknown, and malformed emails alike, and only a known account produces mail. When `site(ctx)` returns no base URL, every request is refused before the account lookup, so a reset link is never built from the request host. The confirm endpoint answers one `400 { error: "invalid_token" }` for unknown, expired, superseded, and reused tokens. The app declares the password policy as `passwordPolicy`; the framework enforces it in the input schema, so a rejected password does not burn the token. Hashing the new password goes through the declared hasher's `hash`.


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

`verifyCurrentPassword` answers `null` when the current password does not match, and otherwise names the stored hash the change must still find, or `null` as `expectedPasswordHash` when no credential row exists yet, so an account whose password still lives outside the credential table materializes its row on the first change. The store contract is `changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically` under `atomicity: "transactional"`: one transaction checks the expected hash, writes the new hash, increments the credential epoch, and invalidates the user's unused reset tokens. A current password that does not match and a credential that changed underneath the request answer the same `400 { error: "invalid_current_password" }`. Rate limits are required, count failures, reset on success, and key by the session unless another key is declared. The epoch increment signs out the user's other sessions; the current session stays signed in only when `onChanged` moves it to the new epoch, as above, and without that declaration it is signed out with the rest. Registration and email verification are not part of the framework: account creation stays app code, and the credential table is where a created account lands.

The store contract names the atomicity it requires. A password reset store declares `atomicity: "transactional"` and provides `issueReplacingPreviousAndEnqueueingMailAtomically` and `redeemClaimingTokenUpdatingPasswordAndEpochAtomically`; a store that cannot make those steps atomic, including a single-process memory store, is rejected instead of being silently weakened. Issuing invalidates every earlier token for the user, records the new token, and inserts the mail into the outbox in one transaction. Redeeming claims the token, invalidates the user's other tokens, writes the new password hash, and increments the credential epoch in one transaction, so exactly one redemption wins and existing sessions see a stale version. Tokens are 32 bytes from the platform CSPRNG, are single-use and expiring, and only their SHA-256 hash is stored. The credential table stays the app's: the store declaration names its table and its user id, password hash, and epoch columns, plus the epoch a credential starts at before its first reset.

The mail outbox is the same contract without the reset. `insertIfAbsent` records a message under a caller-chosen idempotency key, and inserting the same key again returns the existing entry instead of a second copy. Inserting the outbox row in the same transaction as the business update that caused the mail is the point of the pattern: either both commit or neither does, and a relay delivers the mail afterwards. A store declares `atomicity: "transactional"` or `"single-process"`; the memory store is the single-process one, and a store that cannot claim atomically is rejected. A message carries a required text `body` and may add an `html` alternative beside it, as in `multipart/alternative`: the sender receives both, neither is derived from the other, and html-only mail is not accepted. The reset endpoint's `mail` declaration returns the same pair.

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

The relay claims due entries under a lease, so two relays do not send the same entry while a lease is live, and only the lease holder can record the outcome. A failed attempt waits `backoffBaseMs` doubled per attempt, capped at `backoffMaxMs`, and the entry becomes a dead letter when the attempt budget is spent; a dead letter can be requeued under the same idempotency key while its body is still stored. The sender receives the idempotency key with the message, because delivery is at-least-once: a lease can expire during a slow send, or a process can die after sending and before recording it, and the relay will send again. Pass the key to the mail provider when it can deduplicate. `bodyRetention` declares what happens to the stored body and its html alternative: `"clear-on-terminal"` clears them when the entry is sent, dead, or cancelled, `"clear-on-sent"` keeps them on dead letters and cancellations for inspection, and `"retain"` keeps them always. Mail carrying a secret, such as a reset link, declares `"clear-on-terminal"`. A relay guard can cancel a claimed entry instead of sending it, for mail that a later change has superseded. A due row whose fields do not match the table schema is a corrupt row, not a delivery failure: `claimDue` quarantines it as a dead letter with the identifying error recorded in `last_error`, returns the readable claimed entries beside the corrupt-row messages, and the relay delivers the rest of the claim before throwing an error naming each quarantined row by id, idempotency key, and rowid, with the table to fix or delete it in. One poison row therefore does not stop the relay or block later mail, and the next relay proceeds; reading the corrupt row itself, for example through `list`, still throws the identifying error until the row is fixed or deleted. The same identifying form names a corrupt credential row a password reset redemption reads back.

SQLite and D1 implementations ship in `@kamski-js/stores/sqlite` and `@kamski-js/stores/d1` as `createSqliteMailOutboxStore`, `createSqlitePasswordResetStore`, `createSqlitePasswordChangeStore`, `createD1MailOutboxStore`, `createD1PasswordResetStore`, and `createD1PasswordChangeStore`. The SQLite stores take a `path` or a shared `driver` from `createSqliteDriver(db, scope)`, which declares whether the wrapped database is in memory (`"process"`) or a file on this machine (`"host"`), so the outbox, the reset tokens, and the app's credential table can live in one database file and one transaction. On D1 each atomic operation is one `batch`, which D1 runs as a single transaction across isolates. The framework tables are `kamski_mail_outbox` and `kamski_password_reset_tokens`, created when absent.

## Background jobs

Each job declares a payload schema and a handler. A job without a payload declares `v.null()`, and `null` is the payload on every transport. The schema describes the wire payload itself, so transform schemas such as `v.coerce` are rejected: the payload is validated when it is enqueued, when a schedule is declared, and again before the handler runs. A payload that fails validation at run time is a deterministic error: it is not retried, and goes to the dead letters on the memory queue or to the dead letter queue on a Cloudflare queue, with `onError` reporting it either way. Payloads cross a queue as JSON within a 131072 byte message limit on both transports, so a payload is null, a boolean, a finite number, a string, an array, or a plain object made of those. Class instances, `Date`, `Map`, file values, circular references, and `undefined` fields are rejected at enqueue time; pass an identifier and load the data in the handler instead. Enqueueing snapshots the payload, so later mutation does not reach the handler. A schedule payload is snapshotted and frozen at declaration time, so sharing one object between schedules, or mutating it in a handler, never changes a later occurrence.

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

The framework owns the queue. The `queue` declaration names the transport per runtime: `"memory"` with `concurrency`, `maxPending`, and `deadLetterRetainMs` bounds, `"cloudflare"` with the queue `binding` name and the consumer `batchSize`, `batchTimeoutMs`, `maxConcurrency`, and `deadLetterQueue` settings, or `"custom"` with a `producer` factory that receives `{ binding, ctx, env, jobs }` and returns a queue. The defaults are a memory queue on Node and the Cloudflare binding `"JOBS"` on Workers, so the binding name is declared in exactly one place. `cloudflare.queueBindings` in `kamski.config.ts` now declares producer-only bindings that have no consumer; repeating the jobs binding there is a build error. The build generates the producer binding and the consumer from the jobs declaration: `max_retries` is the largest declared `maxAttempts` minus one, the dead letter queue defaults to `<queue>-dlq` and is omitted when `deadLetterQueue: false` is declared, and the batch settings appear only when declared. The build also generates a `<binding>_DLQ` producer binding for that queue, and the consumer sends the exact original message body there before acknowledging a final handler failure, a payload validation failure, a malformed envelope, or a redelivery beyond the job's `maxAttempts`, whose handler is not run again; the error itself is reported through `onError`, correlated by the envelope `id`. If sending the body fails, or the generated binding is missing from a stale deployment, the message is retried instead of acknowledged, so the body reaches the dead letter queue through the platform retries rather than disappearing; a crash after sending can therefore leave a duplicate copy with the same `id`. Declaring `deadLetterQueue: false` is the explicit choice to keep no dead letter body on Cloudflare. The memory transport's `deadLetterRetainMs` declares how long the memory queue keeps dead letter bodies, from 60000 to 1209600000 milliseconds, defaulting to 345600000 (four days), and the memory queue prunes each letter when its retention expires. Cloudflare queue retention is a queue-side setting, and kamski does not declare it: the cloudflare and custom transports have no `deadLetterRetainMs` field. Because bodies are preserved for that window, a payload carrying a secret belongs behind an identifier the handler loads, or behind `deadLetterQueue: false` on Cloudflare and a short `deadLetterRetainMs` on the memory transport. When a `*.workers.ts` variant replaces the module that declares the jobs, the triggers and the consumer settings are read from the workers bundle, which is the declaration that runs on Cloudflare.

The generated entry builds the producer or memory queue and fills it into the ctx as the `jobQueue` contract field after `createCtx` returns, so `createCtx` does not declare it and returning one is an error. The ctx type is `JobQueueCtx<BaseCtx, Payloads>`, where `BaseCtx` is what `createCtx` returns, and job handlers receive that same ctx, so a handler can enqueue follow-up jobs through `ctx.jobQueue`. The `ctx.jobQueue` type stays narrow: `enqueue` and `delayPolicy` only, with no `drain` or `deadLetters`. An undeclared job name or an invalid payload is rejected before anything is sent. Each queue declares its delay policy as `queue.delayPolicy`: the memory queue takes exact millisecond delays up to 2147483647, and a Cloudflare queue rounds delays up to whole seconds and accepts at most 43200000. The enqueue result reports the `effectiveDelayMs` after rounding. On Node shutdown the schedule runner stops, HTTP drains, and then the memory queue drains within the lifecycle `drainTimeoutMs`; jobs still pending after that are dropped with the process. `createQueueProducer(binding, jobs)` and `createMemoryJobQueue({ ctx, jobs })` remain available when the backend is used on its own or inside a custom producer. A custom producer factory returns a `JobProducer`, which declares every runtime hook explicitly: `deadLetters`, `drain`, `enqueueOccurrence`, and `pendingCount` are each a function or `null`, alongside `enqueue` and `delayPolicy`. Declaring a hook `null` is the explicit send-only choice for that hook; omitting it, adding an unknown field, or declaring a malformed `delayPolicy` is a startup error naming the field. `createQueueProducer` declares `drain`, `deadLetters`, and `pendingCount` as `null` and a real `enqueueOccurrence`; `createMemoryJobQueue` declares all four hooks. A custom producer that delegates to one of them either returns it as it is or wraps it with `wrapJobProducer(producer, { enqueue, delayPolicy })`, which delegates every hook and allows overriding only `enqueue` and `delayPolicy`. Declaring `enqueueOccurrence: null` makes a scheduled occurrence fall back to a plain enqueue: the handler receives `scheduleId: null` and `scheduledAt: null`, the in-process overlap check is lost, and only the `dedupeStore` claim still deduplicates the occurrence and enforces overlap skip.

A schedule is declared once, in `defineJobs` `schedules`, with a required `timeZone: "UTC"`: cron expressions always run in UTC on Node and on Cloudflare, so a local time is converted to UTC in the declaration and no other time zone is accepted. The build reads the schedules from the server declaration and generates the Cloudflare cron triggers from them, converting the day of week to the Cloudflare numbering (1 is Sunday) and registering one trigger per distinct generated expression, so several jobs can share one expression. There is no separate cron declaration in `kamski.config.ts`; a leftover `cloudflare.crons` is rejected. The cron dialect is a subset: exactly five fields, minute, hour, day-of-month, month, and day-of-week, with no seconds or year field. Values are numeric only, in the ranges minute 0-59, hour 0-23, day-of-month 1-31, month 1-12, and day-of-week 0-7, where 0 and 7 are both Sunday. Each field takes `*`, a comma list, a range `a-b`, and a step `*/n` or `a-b/n`. Names such as `JAN` and `MON`, aliases such as `@daily`, and the `L`, `W`, `#`, and `?` extensions are not accepted and are declaration errors. A day field is restricted when it does not cover every day, so `*/2` counts as restricted and `*/1`, `1-31`, and `0-6` do not, however they are spelled. When both day-of-month and day-of-week are restricted, a day matches when either field matches. Cloudflare does not document how it combines the two fields, so the build does not rely on it: such a schedule generates two Cloudflare triggers, one carrying the day-of-month with day-of-week `*` and one carrying the day-of-week with day-of-month `*`, and on a day matching both fields only the day-of-month trigger runs the job, so the pair fires exactly once whether or not a `dedupeStore` is declared. A step without a range, such as `2/5`, is a declaration error naming the `*/5` and `2-59/5` forms to write instead, because other cron dialects disagree on what it means.

A cron firing is an occurrence, identified by the schedule identity and the scheduled time. The schedule identity is the declared `id`, or `<job>:<cron>` by default, and two schedules resolving to the same identity are a declaration error. By default an occurrence is enqueued through the same queue as manual work, so `maxAttempts` and `retryDelayMs` apply to scheduled jobs exactly as to enqueued ones, and the handler sees `job.scheduleId` and `job.scheduledAt`. Declaring `delivery: "direct"` on a schedule is the explicit choice to run the handler in the tick instead and let the next tick be the retry; a direct schedule whose job declares `maxAttempts` other than 1 or a `retryDelayMs` is a declaration error, because those settings would otherwise be silently inert. `overlap: "skip"` drops an occurrence while an earlier occurrence of the same schedule is still pending or running; the default `"allow"` runs them concurrently. On Node, `catchUp: "latest"` fires the most recent missed occurrence once at startup, and the default `"skip"` discards missed occurrences; Cloudflare cron triggers have no catch-up. Firing the same occurrence twice is a duplicate and does not run the handler again. With a shared `dedupeStore`, occurrence deduplication and overlap skipping hold across processes; without one, each process fires its own occurrences, so the handler must be idempotent. On Cloudflare without a `dedupeStore`, overlap skipping is not guaranteed across isolates.

`id` is a correlation id only: it may repeat, and it never deduplicates. Deduplication is declared per job as `idempotency`, and enqueueing such a job must supply `idempotencyKey`, the basis on which duplicates are dropped; supplying a key to a job that does not declare idempotency is rejected. For a scheduled occurrence of an idempotent job, the occurrence identity is supplied as the key automatically. The declaration states the whole policy: `scope` is `"job"` when the same key on different jobs is distinct, or `"queue"` when the key is shared across jobs; `retainPendingMs` is how long the claim is held while the job is pending, running, or waiting to retry; `retainCompletedMs` is how long it is held after success, with `0` releasing it at completion; and a dead-lettered job releases its key at once so it can be enqueued again. `onPayloadMismatch` decides what a reused key with a different payload does: `"reject"` refuses the enqueue, and `"duplicate"` drops it. The result is discriminated: `{ kind: "enqueued", id, effectiveDelayMs }`, or `{ kind: "duplicate", id, idempotencyKey }` carrying the original job's id.

Cloudflare Queues has no idempotency primitive, so a producer or consumer for jobs that declare idempotency requires a `dedupeStore` in the `defineJobs` declaration and refuses to start without one instead of silently ignoring the key. `createD1JobDedupeStore` from `@kamski-js/stores/d1` is the durable store for Workers, usually bound from the environment with `defineDeferredJobDedupeStore`; `createMemoryJobDedupeStore` serves tests and single-process use. The memory queue deduplicates within the queue instance. Deduplication is enqueue-side only and does not give exactly-once execution: a lease can expire before a delayed job runs, and a queue can redeliver a message, so the handler itself must still be idempotent. The handler receives the key as `job.idempotencyKey` to use as that basis.

Tests use the harness from the testing entry instead of assembling a queue by hand. `createJobsHarness({ jobs, createCtx })` from `@kamski-js/backend/testing` or `@kamski-js/frontend/testing` fills `ctx.jobQueue` with a memory queue, using the declared Node memory bounds and `deadLetterRetainMs` unless `concurrency` or `maxPending` overrides are passed, and returns `{ ctx, queue, drain, deadLetters, pendingCount, fireSchedule, fireCron }`. When the declared Node transport is not `"memory"`, the queue choice is required instead of silently substituting a memory queue: `queue: "memory"` runs handlers through an isolated memory queue and the declared producer is not created, while `queue: "declared"` runs the declared producer through the production runtime, with `runtime: "node"` or `runtime: "workers"` selecting the transport and `env` supplying its bindings, so the declared producer keeps its side effects and a queue binding in `env` receives the real envelopes. In declared mode, `drain`, `deadLetters`, and `pendingCount` throw when the declared producer declares that hook `null`. `fireSchedule(id, scheduledAt)` and `fireCron(cron, scheduledAt)` fire an occurrence through the same path as production in either mode, including deduplication and overlap policy, and return the discriminated result (`"enqueued"`, `"duplicate"`, `"skipped-overlap"`, or `"ran"`). A dead letter is `{ attempts, deadAt, errorName, id, idempotencyKey, name, payload, scheduleId, scheduledAt }`, where `deadAt` is when it became a dead letter and its declared retention started, with `scheduleId` and `scheduledAt` null for manually enqueued jobs.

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

Prepare plugins run serially in declaration order, before routes, islands, and endpoints are scanned. After each plugin runs, every declared output must exist, and the build fails naming the plugin when one is missing. Outputs are relative paths inside the app root, and two plugins declare distinct outputs. In dev, a prepare plugin runs at startup and again when a file matching its declared input globs changes, when its module or the config changes, or when a declared output is missing. Input globs are relative to the app root and support `*`, `?`, and `**` as a whole path segment. The build runs prepare plugins on every build, so declared outputs are regenerated from the current inputs instead of being compared by timestamp. `requiredAssets` still declares that a generated asset must be present and non-empty in `public/`, and that check runs before the server bundle is built. Without a prepare plugin, `requiredAssets` checks existence only and a stale generated file still builds, so declaring the generator as a prepare plugin is what keeps the file fresh.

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

A `"build"` collection is embedded only while building. Static pages, feeds, the sitemap, and OG images read it, and its entries stay out of the server and Workers bundles, so a large archive of static content does not grow the deployed server. Reading a `"build"` collection at request time fails with an error naming the declaration. A `"server"` collection is embedded in the server bundle for request-time access from server pages, endpoints, jobs, and search. The declaration is the whole decision: kamski does not infer it from the module graph. Dev keeps the same split: static pages, feeds, and the 404 and 500 pages render from the build module, while server pages, endpoints, and jobs run from the runtime module, so a request-time read of a `"build"` collection fails in dev with the same error.

Entries are read through the generated `#kamski/content` module (`getCollection`, `getEntry`, `resolveReference`, `searchCollection`). That module embeds every entry it serves, so it is not a browser module: importing it from an island or a browser-rendered page fails the build. Islands receive entries through page props, or read them through an endpoint with the generated client `#kamski/client`. Type-only imports of entry types remain available to browser code.

A markdown entry stores its `body` once. `html` is rendered from the body on first access and cached, and search fields declared as `search: ["title", "body"]` search the stored body. When a `"server"` markdown collection exists, the markdown renderer is part of the server bundle; a `"build"` markdown collection renders during the build and adds neither entries nor the renderer to the deployed bundle. Markdown is author-trusted content: a markdown collection declares `trust: "author"` and a markdown page declares `trust: author` in its frontmatter, and both name files the app author controls in the repository. Rendering user-generated markdown is out of scope. The renderer strips a limited set of unsafe HTML from author content, and that stripping is not a sanitizer guarantee for untrusted input; an app that renders markdown its users wrote puts a dedicated sanitizer in front of the HTML or renders the submission as text.

Embedded content grows linearly with entry count and size, across every locale. The build warns in its notes when `"server"` collections embed more than 512 KiB of content, naming the largest collection, and when the server or Workers bundle passes 1 MiB. `kamski analyze` reports the client bundle per file together with the server, Workers, and generated content sizes. Collections read only at build time belong in `"build"` at any scale; `"server"` collections suit request-time search and lookup over a bounded set, and a collection that outgrows that belongs in a store or database behind an endpoint rather than in the bundle.

## Images

Images under `images/` (the directory `imagesDir` declares) are converted during the build into responsive variants at the widths `images.widths` declares, in the formats `images.formats` declares plus the source format, at `images.quality`. The default transformer from `@kamski-js/images` performs the conversion through sharp, an optional dependency of that package: an app that declares its own transformer does not need it, and a missing sharp is a build error naming the install or the `images.transformer` declaration that replaces it. Decoding applies EXIF orientation to the pixels and then drops EXIF and ICC metadata, so a phone photo that relies on the orientation flag comes out upright, and data that is not the format its path declares is rejected instead of being converted under the wrong name. Every variant, including the one at the source size in the source format, is re-encoded from the decoded pixels at the declared quality, so EXIF (including GPS), ICC, XMP, and other source metadata do not carry over, and animation, 16-bit depth, HDR gain maps, and similar source features are not preserved. An image that must be served byte for byte as authored belongs in `public/` instead of `images/`. The declared quality reaches the JPEG (mozjpeg), WebP, and AVIF encoders as their quality value; PNG is lossless and ignores it. Encoded bytes are not promised identical across sharp versions or platforms, which is why the variant cache key carries a version that changes when the default transformer changes. An application declares its own transformer as a module path in `kamski.config.ts`:

```ts
import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  images: { transformer: "./lib/image-transformer.ts", widths: [320, 640, 960], quality: 80 },
});
```

The module exports the transformer as a named `transformer` export or as the default export. A transformer is an object with three async functions: `decode(data, format)` returns the decoded image (`{ data, width, height }` with RGBA pixels) with EXIF orientation already applied, so `width` and `height` are the display dimensions; `resize(image, targetWidth)` returns the image scaled to that width, and `encode(image, format, quality)` returns the encoded bytes. Delegating the parts that stay default is ordinary:

```ts
import { defaultImageTransformer, type ImageTransformer } from "@kamski-js/images";

export const transformer: ImageTransformer = {
  decode: (data, format) => defaultImageTransformer.decode(data, format),
  resize: async (image, targetWidth) => resizeByBoxAverage(image, targetWidth),
  encode: (image, format, quality) => defaultImageTransformer.encode(image, format, quality),
};
```

When more than one image needs conversion, the build converts them in parallel worker threads, up to eight. The transformer module is imported once in the main thread, where it is validated, and once in each worker thread that converts an image, so top-level initialization runs per worker and no state is shared between workers or with the main thread. A transformer therefore keeps any state per worker, avoids main-thread-only APIs and singletons that assume a single instance, and produces the same output for the same input in any thread. A single image converts in the main thread, so the module must work in both places. If the module fails to load or does not export a transformer in a worker, the build fails with an error naming `images.transformer`; the build does not fall back to the default transformer or to in-process conversion.

Generated variants are cached under `node_modules/.cache/kamski/images` when the application has `node_modules`, for the default transformer and for a custom `images.transformer` alike. The cache key covers the source image, the declared widths, formats and quality, and the transformer: for a custom transformer it includes a hash of the transformer module and every file it reaches through relative imports, including type-only imports and files that are hashed without being parsed, such as JSON. Editing the transformer or any of those files therefore regenerates the variants, and an unchanged graph reuses them. Relative imports in the transformer graph must resolve to a file and dynamic imports must use a string literal specifier, so the key can follow them; the build fails naming the file and specifier otherwise. Bare specifiers such as `node:path` or a package name are recorded by name only, so upgrading a package the transformer imports does not change the key: clear `node_modules/.cache/kamski/images` after such an upgrade. Caching also requires the transformer to be deterministic: the same input must produce the same bytes on every build, without timestamps, randomness or counters in the output.

An image can be declared remote instead of placed under `images/`: `images.remote` maps the image path to an https URL, as in `images: { remote: { "cover.png": "https://example.com/cover.png" } }`, and the build fetches it and generates the same variants and manifest entry as a local image. The URL must use https and carry no credentials or fragment, and a remote name that also exists as a local image is an error. A fetch that fails, redirects away from https, or answers with an empty or oversized body fails the build with an error naming the declared image. The cache key hashes the fetched bytes, so changed upstream bytes regenerate the variants on the next build.

## Styles

CSS imported from pages, layouts, and islands, including CSS Modules, is collected into one stylesheet and linked from every document. The collected stylesheet merges the server bundle's CSS first and the client bundle's CSS second, in both build and dev, dropping empty files and files whose whole content repeats an earlier one. A rule imported by both a page and an island therefore appears twice, and the client copy wins a cascade tie against a server-only rule between the two copies; order inside each bundle follows the module graph as Vite emits it. A stylesheet generated into `public/` is a separate link the app places itself, so its cascade position against the collected stylesheet is wherever that link sits in the document. Because every collected rule is served from the app's own origin as a stylesheet, an app using these approaches can declare a strict `style-src 'self'` in `csp.directives` without `'unsafe-inline'`, as long as its own markup carries no inline `style` attributes. Tools that transform styles through Vite, such as vanilla-extract and StyleX, are declared as Vite plugins in `kamski.config.ts`. Tools that generate a stylesheet externally, such as Tailwind CSS and Panda CSS, are declared as prepare plugins: the generator runs before the build scans the app, writes into `public/`, and `requiredAssets` declares that the file must be there.

## Command line

`kamski build` prints a summary: the page, written-file, endpoint and skipped-route counts, the client, server and Workers bundle sizes, and the build notes grouped by kind with duplicates removed and each kind capped. `kamski build --verbose` also lists every written file, endpoint and skipped route and shows every note. `kamski build --json` prints only the machine-readable report (a `version: 1` object with the counts, the full file, endpoint, skipped-route and note lists, and the bundle sizes) for scripts and CI. `kamski analyze` reports the client bundle per file together with the server, Workers, and generated content sizes, and can enforce a client gzip budget with `--budget`.

## Examples

The [`dogfooding/`](dogfooding/) directory contains working sample applications: a bilingual article site, a product catalog, a shop, a live board, a photo submission app, an admin console, a library, and a community hall booking app. Five more applications combine kamski with Hono, Astro, Tailwind CSS, CSS Modules with vanilla-extract, Panda CSS, and StyleX, and external OpenAPI type generation.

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
