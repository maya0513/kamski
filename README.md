# kamski

A full-stack web framework built around declarations. Pages are written as JSX (Preact) components, each page picks one of two rendering modes — SSG (rendered at build time) or SSR (rendered per request) — and JavaScript is shipped only for islands. The same app declares its API as backend endpoints. The framework carries sessions and CSRF, page caching, streaming SSR, typed SSE, content collections, internationalization, image optimization, sitemap and RSS generation, OpenAPI generation, a dev server, and code generation, with adapters for Node and Cloudflare Workers session stores for memory, SQLite, and D1, and page-cache stores for memory, SQLite, Workers KV, and D1. The seams between these parts are declaration-driven and checked: endpoints declare their input, output, and auth (default deny), pages declare their rendering mode and what their cache varies by, and the defaults are the safe ones. Verification is correspondingly thick: a 100% test coverage gate, seven dogfooding apps and four interop apps (Hono, Astro, Tailwind CSS, and external OpenAPI type generation), real-browser tests in CI, and Lean models of the serializer and the backend gate. It runs on Node/pnpm. Each design decision was examined on its own terms; where a preceding framework (Astro, Fresh, mizchi/sol) already had a good answer, kamski borrows it and says so.

A page declares its mode with `mode`; pages that have a `load` function must declare it. SSR pages and endpoints are served by the runtime (adapters for Node and Cloudflare Workers). The API surface is unified on the backend's endpoint declarations.

## Quick start

```tsx
// routes/index.tsx
import Counter from "../islands/Counter.tsx";

export default function Home() {
  return (
    <main>
      <h1>hello</h1>
      <Counter initial={5} since={new Date()} tags={new Map([["a", "b"]])} />
    </main>
  );
}
```

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number; since: Date; tags: Map<string, string> }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

```sh
kamski new my-app   # scaffold a new app
kamski build   # -> dist/ (pages without islands ship no JavaScript at all)
kamski dev     # dev server (renders per request; island edits are HMR, everything else reloads)
kamski start   # runtime (serves the last build: static output in dist plus SSR pages and endpoints; 127.0.0.1:8080)
               # dev and start accept [root] and --port <port>; build accepts [root]
```

`kamski start` serves the output of the last `kamski build` and does not rebuild: run `kamski build` first, and again after changing app code or configuration. Without usable build output it fails immediately and says so. The build cost (bundling, static rendering, image conversion) is paid once at build time, so the serving process loads only the generated server entry and the runtime.

An app carries up to three declaration files at its root, each with its own role. `kamski.config.ts` declares build and framework behavior (`defineConfig`): title, directories, CSP, Cloudflare bindings, and the like. `kamski.server.ts` carries the runtime composition: `createCtx`, observation hooks, and store declarations. `kamski.content.ts` declares content collections. Config is validated strictly: unknown keys, wrong types, and relative paths escaping the app root (`..` segments, including `images.transformer` and `openapi.file`) are rejected, and directory paths are normalized (`./islands/` becomes `islands`). Dynamic routes enumerate their paths with `getStaticPaths`, and data is prepared by `load`. Layouts are `routes/_layout.tsx`. The API is declared as endpoint declarations under `endpoints/` at the app root, and a typed client is generated from the declarations into `.kamski/client.ts`. Shared state for endpoints and `load` is created by `createCtx` in `kamski.server.ts` at the app root. `createCtx` also runs at build time (for example while paths are enumerated), so it must stay cheap and safe to run anywhere: defer heavy work and secret access behind lazy values inside the returned object. The framework freezes that object and hands it to consumers as a read-only view. Markdown pages are `.md` files placed in `routes/`. Route types are generated into `.kamski/types.d.ts`. App shapes are in `packages/frontend/test/fixtures`.

Content collections are declared in `kamski.content.ts` at the app root with `defineCollections` and `defineCollection` from `@kamski-js/frontend/content`. A `"content"` collection reads Markdown files from its declared directory and validates each file's frontmatter against its schema; a `"data"` collection reads JSON and YAML files and validates each file's data the same way. Schemas are written with the backend's `v.*` builders, and a Standard Schema validator from another library works in the same position. A `reference("authors")` field inside a `v.*` schema declares a typed id reference to another collection, and the build checks that every referenced entry exists. The build validates every entry, renders Markdown bodies to HTML, and generates a typed access module at `.kamski/content.ts`: `getCollection(name)` returns every entry in id order, `getEntry(name, id)` returns one entry or `undefined`, and `resolveReference(reference)` returns the referenced entry. Entry types come from the declaration, so `load`, `getStaticPaths`, pages, and feeds read entries with their frontmatter and data typed. Sorting and filtering are ordinary array operations on the returned entries. Validation failures are build errors naming the file and the field, unknown frontmatter and data fields are build errors for `v.*` schemas, and schema output is JSON data, which the generated module carries as settled build-time data. The dev server rebuilds when the declaration file or a collection file changes. Markdown pages in `routes/` keep working beside collections, and a page may declare `title` and `meta` as functions of its load props, which suits a dynamic page rendered from a collection entry.

Internationalization is declared in `kamski.config.ts` with an `i18n` block naming the supported locales, the default locale, and the URL shape. Locale tags are BCP 47 tags the app chooses, such as `ja` or `ja-JP`; the framework validates the tag shape with `Intl.Locale` and stores the canonical form. With `prefixDefaultLocale: false` (the default) the default locale keeps short URLs and every other locale carries its tag as the first path segment; with `true` every locale is prefixed, and a URL in the other shape answers 404. Readers pick a language through links the app renders, and the document `lang`, `hreflang` alternates, the sitemap, and RSS feeds follow the locale of each URL. UI text lives in one dictionary file per locale under `messagesDir` (`messages` by default), written as `messages/<locale>.ts`, `.js`, or `.json` with a default-exported object. Messages use simple `{name}` substitution by default, or ICU MessageFormat with `messageFormat: "icu"`, covering arguments, number, date, and time formats, plural and selectordinal with offsets and explicit values, select, nesting, and apostrophe quoting. The build generates `.kamski/i18n.ts` with the `Locale` and `MessageKey` types, a `t(locale, key, values)` translator whose keys are checked against the default dictionary, `localizedPath` and `localeFromPath` helpers, and `Intl`-based formatters for dates, numbers, currency, percent, relative time, and lists, also exported from `@kamski-js/frontend/i18n`. A translation missing from a non-default dictionary is a build error by default; `missingTranslation: "fallback"` renders the default locale text and reports the gap as a build note, and unused dictionary keys are reported the same way. The dev server regenerates the module and re-runs the same checks when a dictionary changes. Content collections take a locale dimension with `localized: true`: files are named `<id>.<locale>.md` or `<id>.<locale>.yaml`, the same id reads each locale version through `getCollection(name, locale)`, `getEntry(name, id, locale)`, and `resolveReference(reference, locale)`, and a missing translation answers `undefined` by default or the default locale entry with `missingContent: "fallback"`. Page `load`, `getStaticPaths`, layouts, and feed item functions receive the request `locale`, SSG pages render once per locale, and feeds render once per locale with a localized path and `<language>`. The page cache key carries the full pathname, so locale-prefixed URLs cache separately by construction, and client navigation syncs the document language and `hreflang` links after each transition. Markdown pages in `routes/` render the same body in every locale with the surrounding layout localized.

Markdown is author-trusted content: pages in `routes/` and collection bodies are written by the app's authors, in the same trust position as the app's components. The renderer strips a fixed list of dangerous raw HTML from the rendered output — `script`, `style`, `iframe`, `object`, `embed`, `form`, `base`, `meta`, `link`, `input`, and `button` elements, event-handler attributes, and `javascript:`, `data:`, and `vbscript:` URLs — as a guard against accidental inclusion, and that fixed removal list is the renderer's contract. Content arriving from untrusted sources goes through escaped text in a component, or through a sanitizer the app chooses for that content.

Setting `openapi: { title, version }` in the config writes `openapi.json` into the build output. The document carries each endpoint's declared input and output schemas, the declared success status (`status`, defaulting to 200) and declared error responses (`errors`, a map from status to a schema, a raw output, or a schema with a description), the session-cookie security scheme and the CSRF header parameter from its auth declaration, and the framework error responses in the shapes the dispatcher returns: validation failure, unauthorized, CSRF failure, not found, payload too large, unsupported media type, and internal error, each listed on the operations whose declarations can produce it. A handler that returns a `Response` directly answers with a declared status and body shape, and the dispatcher validates that response against the declaration. Custom requirements declare their document parts with the `openapi` option of `requirement(...)`: a description, a security scheme, a header parameter, and error responses, and every requirement also appears by name in the operation's `x-kamski-requirements` extension. Coerced query and form values carry their logical types and constraints in the document, so a `v.coerce.number({ int: true, min: 0 })` parameter reads as an integer with a minimum, and `v.array` length bounds read as `minItems` and `maxItems`.

Two config declarations guard the build and the generated server. `maxBodyBytes` sets the request body limit of the generated server in bytes, with a default of 1,000,000; the build notes each endpoint whose declared `v.file` sizes total up to the limit, because the multipart framing adds bytes beyond the file contents, and the note names the limit and the remedy. `requiredAssets` lists public files the build requires, such as a stylesheet generated by an external CSS tool before the build: the build fails with an error naming the asset when a declared asset is missing from the public directory or empty.

Sessions are managed with `createSessionManager` from `@kamski-js/backend` over a `SessionStore` (memory, SQLite, or D1); a store read returns the data with its expiry. Session and CSRF cookies are `Secure` and `SameSite=Lax` by default, with `sameSite: "Strict"` and `hostPrefix: true` (the `__Host-` cookie-name prefix) as explicit `createSessionManager` options applying to both cookies, and the secret (at least 32 bytes) rotates through `previousSecrets`: new cookies are signed with the current secret, verification accepts the current and previous ones. With a positive `ttlSeconds`, `slidingExpiration: true` opts into sliding expiration: reading a session whose remaining lifetime is at most half the ttl extends it by the full ttl and reissues the session and CSRF cookies (same session id); `slidingExpiration: { renewWithinSeconds }` sets that threshold explicitly, and `maxLifetimeSeconds` caps the total lifetime from creation. Renewal and `updateSession` write through the store's optional `updateIfPresent`, an atomic conditional update that applies only while the session exists and is unexpired, so a session deleted or expired in the meantime stays gone; the memory, SQLite, and D1 stores implement it. A custom store declares the same capability by implementing `updateIfPresent`, and stores without it get the re-read behavior, which narrows the race to the interval between that re-read and the write. The store is part of the app's trusted infrastructure: session records and page-cache entries are stored as plain JSON in the database, and the deployment protects that database with the same care as its other server-side state, through filesystem permissions for a SQLite file and access control for D1 and KV. Login rate limiting is app policy in the same way: the threshold, the window, and the key are the app's choices, composed in the login endpoint from the session parts, and the dogfooding apps carry a reference shape (per email address, five failures, a fifteen-minute window).

An SSR page declares page caching with `cache: { ttlSeconds, tags }`, and app code invalidates by tag through the generated `invalidatePageCache`. Each tag carries a generation number in the store: a render that misses the cache snapshots the generations of its declared tags before `load` runs, invalidation advances the generation and deletes the tagged pages in the same step, and the render's page is stored only while the snapshot still matches, so a page rendered from data read before an invalidation stays out of the cache. The memory, SQLite, and D1 stores check the snapshot atomically with the store write. Workers KV checks the snapshot with a read before the write, and its eventual consistency means an invalidation can still be overwritten by a render that started before it, with the stored page then living until its ttl or the next invalidation. Eventual consistency fits the page cache well: a cached page is a copy of a render the app produces again on a miss, and a page or an invalidation becoming visible in another place a moment later only shifts which render a request receives within the entry's ttl. A custom page cache store declares the capability by implementing `tagGenerations` and honoring the snapshot passed to `set`; stores without it store every rendered page. Cache keys carry a per-build generation prefix, so pages from an earlier build stay unreachable after a deploy while tag generations keep advancing in the shared store.

## Deploying to celld

[celld](https://celld.dev) runs a Workers application on your own machines with an object-storage bucket as the fleet state. Prepare a bucket in S3-compatible storage and provide its credentials through the standard AWS credential chain (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`); an S3-compatible endpoint goes in `--endpoint`, and Google Cloud Storage and Azure Blob Storage buckets take the `gs://` and `az://` forms. Then build the app and deploy the generated Cloudflare output, and start a celld node against the same bucket:

```sh
kamski build
celld deploy .kamski/cloudflare --bucket s3://my-cells-bucket
celld --bucket s3://my-cells-bucket --listen 127.0.0.1:8080
```

`celld deploy` bundles the Worker with the `esbuild` binary from `PATH`. The build generates `.kamski/cloudflare/wrangler.jsonc` from the same declaration as the cf configuration, together with the static assets under `.kamski/cloudflare/assets/` (the `_headers` rules included), so the deployed Worker carries the `ASSETS` binding and every KV and D1 binding declared in `kamski.config.ts`. Each build regenerates the generated files, and files you place beside them, such as `.dev.vars` for `celld dev .kamski/cloudflare`, stay in place across rebuilds. Worker variables for a deployment go in the `vars` field of the wrangler configuration at deploy time, after the build step. A running node adopts a new deployment from the bucket in place, so repeating `kamski build` and `celld deploy` rolls out a new version.

## Repository layout

- `packages/frontend` — the frontend side (`@kamski-js/frontend`: serializer, islands, build, CLI), tests (with a 100% coverage gate), benchmarks
- `packages/backend` — the backend side (`@kamski-js/backend`: declaration-style endpoints, a purpose-built validator, a static dispatch table)
- `proofs` — Lean 4 models and proofs for the serializer and the backend gate (the scope of the proofs is stated in `proofs/README.md`)
- `dogfooding` — seven fictional applications exercising the framework in combination, plus the Playwright browser tests
- `docs` — comparison tables, a glossary, and performance measurements

## Development

Toolchain: mise (Node LTS, pnpm latest, elan for Lean, celld for the Workers smoke). The task runner is Vite+ via pnpm.

```sh
mise install
pnpm install
pnpm run build          # pack both packages
pnpm run check          # format + lint + types, both packages
pnpm run typecheck      # tsc --noEmit, both packages
pnpm run test           # all tests, 100% coverage gate
pnpm run test:browser   # Playwright tests against the built dogfooding apps
pnpm run bench
cd proofs && lake build # Lean models (elan provides the toolchain)
```

## License

MIT. See [LICENSE](LICENSE).
