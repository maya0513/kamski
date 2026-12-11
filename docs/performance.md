# Performance characteristics and how they are measured

kamski's current performance characteristics, and how they are measured. The numbers below are the baseline measured on 2026-12-11 (see "Baseline measurement record"), replacing the previous guide values; they are single-machine development-time numbers and are not a CI gate.

## Measurement method and cautions

- The microbenchmarks use mitata and live in `packages/frontend/bench/` and `packages/backend/bench/`. Running `pnpm bench` at the repository root runs both packages' benches. What each bench covers is in each package's `bench/README.md`.
- On this machine the CPU clock varies in the 0.85–3.0 GHz range, and absolute values move substantially with whether other work runs in parallel. Treat absolute values as a guide to "order of magnitude and shape", and judge the effect of a change by the ratio of an A/B taken close together, before and after. Without a warm-up load the first bench in a run measures at about 1.3 GHz and the rest at about 3.0 GHz, so the baseline run below starts with a 20-second busy loop.
- mitata's group comparisons can manufacture apparent differences through bias in the groups' execution order. For close comparisons, interleaved-block measurement, running the two variants in alternating blocks, is used alongside.
- mitata batches fast functions (4096 iterations per sample), so a destructive operation measured bare would turn into operating on a missing entry after the first iteration. Store delete and tag invalidation are therefore measured as set + delete / set + invalidateTags cycles; the destructive part alone is approximately the cycle minus the set measured in the same run, and that subtraction is rough.
- HTTP end-to-end throughput varies widely on this machine (over ±30% even on the same path) and cannot be used to verify small differences. Verification of delivery paths is done by A/B of the individual parts.
- KV store numbers run against an in-memory fake of the namespace and D1 numbers against the test suite's `node:sqlite` compatibility layer (`test/d1-compat.ts` in each package). They cover the framework-side serialization and query shape, not the real bindings' network cost. SQLite numbers use a temp file with WAL, as in production use.

## Baseline measurement record (2026-12-11)

- Machine: development ThinkPad, AMD Ryzen 7 7735HS. Node v26.15.0, pnpm 12.28.0. Commit `6eb7ad8` (bench additions on top of `8992abc`; framework `src` unchanged).
- Microbenchmarks: 2026-12-11 10:27–10:30 JST, all 16 bench files run sequentially with `node bench/<name>.bench.ts`, no other heavy work in parallel, load average about 0.6–1.1, mitata clock estimate about 3.01–3.03 GHz for every file after the warm-up. Values below are mitata averages; p75 is close to the average in most cases and is not repeated here.
- Dogfooding apps: 2026-12-11 10:30–10:34 JST. Build times are the direct `kamski build` binary in each app (see the pnpm note under "Builds and output"). Cold removes `dist/`, `.kamski/`, and `node_modules/.cache/kamski/` (the image cache); warm is the immediately following rebuild. Dev startup is process start of `kamski dev` to the first HTTP 200 on `/`, measured twice.

### Backend

| Bench | Case | Average |
| --- | --- | --- |
| body | POST /echo-text (JSON body 10 KB) | 32.10 µs |
| body | POST /upload (multipart, file 50 KB) | 229.42 µs |
| body | GET /search (query spec + query string) | 5.06 µs |
| dispatch | GET /health (public, output check) | 4.59 µs |
| dispatch | GET /users/1 (requirement + params + output check) | 6.10 µs |
| dispatch | POST /users (body validation + output check) | 21.95 µs |
| dispatch | POST /users invalid body (400) | 18.33 µs |
| dispatch | miss (15 routes) | 0.73 µs |
| dispatch | GET /files/a/b/c (rest hit) | 4.93 µs |
| dispatch | GET /search (array query) | 5.66 µs |
| dispatch | POST /shops/1/orders (heavy validation, 50 items) | 66.52 µs |
| dispatch | GET /%zz (malformed %, miss) | 0.89 µs |
| hooks | GET /health (no hooks) | 4.70 µs |
| hooks | GET /health (empty hooks object) | 4.13 µs |
| hooks | GET /health (hooks with callbacks) | 5.73 µs |
| openapi | generateOpenApi (12 routes) | 22.25 µs |
| session | readSession (fresh request, verify + store get) | 5.45 µs |
| session | readSession (same request, verified-id memo) | 0.30 µs |
| session | dispatch GET /profile (session requirement) | 11.66 µs |
| session | dispatch POST /profile (session + CSRF) | 28.76 µs |
| sse | formatSseEvent (data only) | 0.12 µs |
| sse | formatSseEvent (id + event + data) | 0.23 µs |
| sse | sseResponse 100 events (untyped) | 185.41 µs |
| sse | typedSseResponse 100 events (validate + serialize) | 257.68 µs |
| sse | typedSseResponse 100 invalid events (validate + drop) | 330.44 µs |
| sse | createSseStream 100 events (enqueue + read) | 63.47 µs |
| validator | flat object (ok) | 0.12 µs |
| validator | nested object + array of 10 (ok) | 2.17 µs |
| validator | union (3rd alternative) | 0.19 µs |
| validator | flat object (failure, issues) | 0.22 µs |
| validator | Standard Schema validate, flat object | 0.13 µs |

Session stores, each populated with 1,000 entries:

| Store | get hit | get miss | set overwrite | set + delete cycle |
| --- | --- | --- | --- | --- |
| memory | 0.21 µs | 0.14 µs | 7.39 µs | 9.36 µs |
| SQLite (file) | 5.58 µs | 3.80 µs | 57.24 µs | 83.10 µs |
| KV (in-memory fake) | 1.19 µs | 0.31 µs | 0.68 µs | 2.44 µs |
| D1 (node:sqlite compat) | 11.07 µs | 6.22 µs | 94.60 µs | 99.42 µs |

### Frontend

| Bench | Case | Average |
| --- | --- | --- |
| cloudflare | dynamic page | 18.17 µs |
| cloudflare | static hit (ASSETS stub) | 4.48 µs |
| cloudflare | 404 miss | 14.98 µs |
| page-cache | PageCache.get hit / miss | 4.0 ns / 3.9 ns |
| page-cache | requestMayUseCache (no auth headers / cookie) | 0.13 µs / 0.13 µs |
| render | renderToString plain page (baseline) | 6.35 µs |
| render | renderPage plain page (no islands) | 8.11 µs |
| render | renderPage 3 islands | 13.86 µs |
| render | renderDocument 3 islands + loader | 15.34 µs |
| router | matchPattern static / param / rest | 0.20 / 0.49 / 0.70 µs |
| router | match static / param / miss / rest (45 routes) | 0.77 / 0.78 / 0.57 / 0.79 µs |
| router | match malformed % (miss, 45 routes) | 0.41 µs |
| router | match last static / miss (502 routes) | 18.00 / 3.91 µs |
| router | match last static / param after statics / miss (5,002 routes) | 185.63 / 188.91 / 45.09 µs |
| runtime | static hit | 4.60 µs |
| runtime | backend endpoint hit | 5.59 µs |
| runtime | dynamic page (load-less render) | 6.83 µs |
| runtime | backend miss → page render | 5.75 µs |
| runtime | 404 miss | 4.46 µs |
| serializer | serialize rich payload | 34.71 µs |
| serializer | deserialize rich payload | 55.89 µs |
| serializer | round-trip rich payload | 91.76 µs |
| serializer | JSON.stringify / JSON.parse plain payload (baseline) | 2.38 / 4.75 µs |
| stream | renderPageStream shell (first chunk, 10 boundaries) | 55.55 µs |
| stream | renderPageStream total (10 resolved boundaries) | 111.75 µs |
| stream | renderPageStream total (plain page) | 10.63 µs |
| stream | renderPageResolved total (10 resolved boundaries) | 97.24 µs |
| stream | streamDocumentResponse shell (first read) | 63.89 µs |
| stream | streamDocumentResponse total (read to end) | 149.01 µs |

Page-cache stores, each populated with 1,000 entries of about 2 KB:

| Store | get hit | get miss | set overwrite (1 tag) | set + invalidateTags cycle (1 tagged) |
| --- | --- | --- | --- | --- |
| memory | 0.24 µs | 0.19 µs | 0.21 µs | 17.80 µs |
| SQLite (file) | 6.81 µs | 3.81 µs | 907.43 µs | 1.17 ms |
| KV (in-memory fake) | 2.18 µs | 0.39 µs | 4.30 µs | 8.82 µs |
| D1 (node:sqlite compat) | 12.19 µs | 6.66 µs | 364.92 µs | 609.95 µs |

### Dogfooding apps

Client bundle is every `.js` file under `dist/assets/` (client loader, islands, shared chunks); gzip is level 9 per file, summed.

| App | Client JS | Client JS (gzip) | Build cold | Build warm | Dev ready (2 runs) |
| --- | --- | --- | --- | --- | --- |
| admin | 37,203 B | 14,357 B | 0.79 s | 0.75 s | 0.83 / 0.84 s |
| articles | 26,354 B | 10,190 B | 4.55 s | 0.55 s | 0.82 / 0.85 s |
| catalog | 36,412 B | 13,810 B | 8.89 s | 0.44 s | 0.80 / 0.78 s |
| live | 35,488 B | 14,541 B | 0.38 s | 0.39 s | 1.35 / 1.35 s |
| shop | 41,810 B | 16,607 B | 4.25 s | 0.48 s | 0.79 / 0.84 s |
| upload | 38,684 B | 14,649 B | 2.60 s | 0.45 s | 0.83 / 0.82 s |

## Current performance characteristics

### Matching and dispatch

- The dispatch table narrows candidates by an index on the first segment, and the candidate list preserves the original table's order (the contract "the table's order is the priority" stands). Path splitting and decoding happen in a single pass. Broken % encodings are passed through by a pre-check, so no exception cost is paid.
- Query keys that are collected as arrays are determined by the schema's shape, so introspection happens only once, through memoization per schema identity.
- At 45 routes `router.match` is about 0.8 µs, but the router is a linear scan: the last static route costs 18.00 µs at 502 routes and 185.63 µs at 5,002 routes, and even a miss costs 45.09 µs at 5,002 routes. The backend dispatch table, which indexes by first segment, misses in 0.73 µs at 15 routes.
- Most of POST's cost is on the platform side (undici's Request construction, body reading, Response construction); the framework-side gate and matching are in the 1–3 µs range. Heavy validation (nested body, array of 50 items, params, coerced query) brings dispatch to 66.52 µs, of which the validator's share is visible in the validator bench (nested + array of 10 alone is 2.17 µs).

### Validation and serialization

- The validator precomputes the results of scanning declarations at schema construction time and reuses them. A flat object is 0.12 µs, nesting plus an array of 10 is 2.17 µs, and Standard Schema's `validate` is 0.13 µs.
- The serializer's round-trip for a rich payload (Date, RegExp, Set, Map, BigInt, 50 items sharing a reference) is 91.76 µs, against 7.13 µs for JSON.stringify + JSON.parse of the plain subset. Across rendering as a whole, preact-render-to-string dominates, and the framework's addition is limited to island collection and props serialization.
- Typed SSE adds about 0.72 µs per event over untyped `sseResponse` with the same payload (257.68 vs 185.41 µs per 100 events): schema validation plus JSON serialization. Invalid events cost more, 3.30 µs per event, because issues and the validation error are assembled for each dropped event. The untyped async-iterable path itself costs 1.85 µs per event, against 0.63 µs per event for `createSseStream`'s direct enqueue.

### Sessions, hooks, and stores

- A signature is a deterministic function of (key, payload), so results are memoized per manager (cap 1,024 entries). Signature verification results are also memoized per Request (the storage side is read every time). `readSession` on a fresh request is 5.45 µs at about 3 GHz; the same request again is 0.30 µs.
- The remaining floor is platform cost: WebCrypto signing itself, and its first-time initialization, stay on the platform side as long as the Web-standard crypto API is used (not re-measured in this baseline).
- Observation hooks make no snapshot when no callback is registered, so their addition is nearly zero (4.70 µs without hooks vs 4.13 µs with an empty hooks object is within run-to-run and group-order noise; callbacks cost about 1 µs).
- The memory session store's `set` scans every entry to sweep expired ones: at 1,000 entries set is 7.39 µs while get is 0.21 µs. The memory page-cache store's `invalidateTags` likewise scans every entry: the set + invalidateTags cycle is 17.80 µs at 1,000 entries while set alone is 0.21 µs.
- The SQLite page-cache store's `set` is 907.43 µs at 1,000 entries, far above the SQLite session store's 57.24 µs and the D1 page-cache store's 364.92 µs (compat layer). Its set runs a transaction containing an expiry sweep, a tag-table sweep (`DELETE ... WHERE key NOT IN (SELECT key FROM page_cache)`), the upsert, and tag replacement. The D1 page-cache set runs the same sweeps in one batch.
- OpenAPI generation is 22.25 µs for a 12-row table, negligible as build-time processing.

### Static serving, caches, and streaming

- Static file resolution results (including misses) are memoized per pathname (because dist does not change while running). A load page-cache hit is about 4 ns.
- Streaming SSR of a page with 10 already-resolved `AsyncBoundary` tasks: shell (first chunk) 55.55 µs, total 111.75 µs, against 97.24 µs for `renderPageResolved` and 10.63 µs for streaming a plain page. Through `streamDocumentResponse` the shell is 63.89 µs and the total 149.01 µs. The boundary machinery, not the shell render, is most of the total.

### Builds and output

- Image variants are cached in `node_modules/.cache/kamski/images/`. Apps with images pay the conversion on a cold build (catalog 8.89 s cold vs 0.44 s warm; articles 4.55 vs 0.55 s; shop 4.25 vs 0.48 s; upload 2.60 vs 0.45 s) and the cache removes nearly all of it. Apps without images build in 0.38–0.79 s either way. The cache is not used for user-provided transformers or for apps without node_modules.
- Measuring through `pnpm run build` adds about 1.9–2.4 s per invocation on this machine (admin: 2.69–3.19 s via pnpm vs 0.77–0.80 s direct, interleaved), because pnpm's dependency verification runs the minimumReleaseAge policy check. Build numbers above therefore use the direct binary; the pnpm overhead is not framework build time.
- Client output is minified with rolldown's `output.minify` (because in a lib-format build `build.minify` does not take effect). Server-side output is not minified: readability of stack traces is preferred over byte count. The largest client chunk (the shared runtime chunk, or `client.js` itself in articles) dominates every app's bundle: about 24–34 KB raw, 9–13 KB gzip of the 10–17 KB gzip total.

## Tuning candidates (from this baseline)

Each candidate is a cost actually visible above, with the measurement that shows it. Order is by measured size, not by expected ease.

1. **SQLite (and D1) page-cache `set` sweeps.** 907.43 µs (SQLite) and 364.92 µs (D1 compat) per set at 1,000 entries, and invalidateTags adds roughly 260 / 245 µs on top of set in the cycle. The per-set expiry sweep and tag-table sweep scan tables that grow with the cache. Candidates: sweep only when something is known expired, index-assisted tag cleanup, or moving sweeps off the set path. Verify with the page-cache-store bench at 1,000 entries and a larger population.
2. **Frontend router linear scan.** 185.63 µs for the last static route and 45.09 µs for a miss at 5,002 routes; 18.00 µs at 502 routes. The backend dispatch table already indexes by first segment while preserving table order; the page router does not. Verify with the router scale cases.
3. **Cold-build image conversion.** 2.2–8.4 s of the cold build in image-using apps (cold minus warm), already substituted by the image cache on warm builds. Any improvement needs faster codecs or parallelism; the cache is the current answer.
4. **Memory session store `set` expiry scan.** 7.39 µs at 1,000 entries against 0.21 µs get, growing linearly with live sessions. Candidates: sweep amortized or only when the earliest expiry has passed. Verify with the session-store bench.
5. **Memory page-cache `invalidateTags` scan.** About 17.6 µs (cycle minus set) at 1,000 entries, growing linearly. A tag-to-keys index would make it proportional to the tagged entries, as the KV store already is (cycle 8.82 µs including set, against an in-memory fake).
6. **Serializer round-trip.** 91.76 µs for the rich payload, deserialize (55.89 µs) more than serialize (34.71 µs). Island props pass through this on every render and hydration, so the per-island share is what matters; profile which payload kinds (shared references, Map/Set, Date/RegExp/BigInt) dominate before changing the format.
7. **SSE async-iterable path.** `sseResponse` costs 1.85 µs per event against 0.63 µs for direct enqueue, and typed validation adds 0.72 µs per event (3.30 µs for a dropped invalid event). The pull-per-event stream machinery is most of the untyped cost; batching pulls or enqueueing multiple events per pull is the lever to test.
8. **Streaming boundary overhead.** 10 resolved boundaries take streaming total from 10.63 µs (plain) to 111.75 µs, and `streamDocumentResponse` adds about 37 µs over `renderPageStream` total. Profile patch-chunk generation and the settled-boundary draining before changing the protocol.
9. **`live` dev startup.** 1.35 s in both runs against 0.78–0.85 s for the other five apps. Cause not yet identified; profile dev startup for `live` before treating it as a framework cost.
10. **Largest client chunk size.** About 9–13 KB gzip of every app's 10–17 KB gzip client total is the largest (shared runtime) chunk. What is in it (runtime, navigation, serializer, signals) decides whether tree-shaking or splitting can move it; measure composition first.

## Remaining bottlenecks

- Cold-build image conversion and the per-invocation pnpm policy check (about 2 s through `pnpm run build`, outside the framework) dominate wall-clock build time in the shapes measured above.
- The cost of WebCrypto signing itself, and its first-time initialization, remain on the platform side as long as the Web-standard crypto API is used.

## Optimizations not taken

- Minifying server output: readability is preferred.
- Applying `moduleSideEffects: false` across the board: it risks dropping side effects of dependency packages, so it is limited to the framework's own modules.
- Removing the integrated handler's double URL parse: measured at about 0.1–0.2 µs, which does not justify changing the generated entry's contract.
