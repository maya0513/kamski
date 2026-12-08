# Performance characteristics and how they are measured

kamski's current performance characteristics, and how they are measured. The numbers were measured on the development ThinkPad (Node 26) with the current implementation; they are single-machine development-time numbers and are not a CI gate.

## Measurement method and cautions

- The microbenchmarks use mitata and live in `packages/frontend/bench/` and `packages/backend/bench/`. Running `pnpm bench` at the repository root runs both packages' benches. What each bench covers is in each package's `bench/README.md`.
- On this machine the CPU clock varies in the 0.85–3.0 GHz range, and absolute values move substantially with whether other work runs in parallel. Treat absolute values as a guide to "order of magnitude and shape", and judge the effect of a change by the ratio of an A/B taken close together, before and after.
- mitata's group comparisons can manufacture apparent differences through bias in the groups' execution order. For close comparisons, interleaved-block measurement, running the two variants in alternating blocks, is used alongside.
- HTTP end-to-end throughput varies widely on this machine (over ±30% even on the same path) and cannot be used to verify small differences. Verification of delivery paths is done by A/B of the individual parts.

## Current performance characteristics

### Matching and dispatch

- The dispatch table narrows candidates by an index on the first segment, and the candidate list preserves the original table's order (the contract "the table's order is the priority" stands). Path splitting and decoding happen in a single pass. Broken % encodings are passed through by a pre-check, so no exception cost is paid.
- Query keys that are collected as arrays are determined by the schema's shape, so introspection happens only once, through memoization per schema identity.
- Current guide values (at about 3 GHz, a table of 45 routes / 12 rows): `router.match` about 0.80 µs static / about 0.78 µs parameterized / about 0.56 µs miss. dispatch is about 4.4 µs for GET /health, about 0.72 µs for a miss. A static hit in the integrated handler is about 5.0 µs.
- Most of POST's cost is on the platform side (undici's Request construction, body reading, Response construction); the framework-side gate and matching are in the 1–3 µs range.

### Validation and serialization

- The validator precomputes the results of scanning declarations at schema construction time and reuses them. A flat object is 0.15–0.50 µs, nesting plus an array of 10 is about 2.1 µs, and Standard Schema's `validate` is about 0.14 µs (all guide values).
- The serializer's round-trip for a rich payload is about 93 µs (at about 3 GHz). Across rendering as a whole, preact-render-to-string dominates, and the framework's addition is limited to island collection and props serialization.

### Sessions and hooks

- A signature is a deterministic function of (key, payload), so results are memoized per manager (cap 1,024 entries). Signature verification results are also memoized per Request (the storage side is read every time). `readSession` (a new request) is about 11.8 µs (at about 1.3 GHz).
- The remaining floor is platform cost: WebCrypto's `crypto.subtle.sign` is about 31 µs/op, and the crypto subsystem's initialization is about 13.5 ms once per process.
- Observation hooks make no snapshot when no callback is registered, so their addition is nearly zero.

### Static serving and caches

- Static file resolution results (including misses) are memoized per pathname (because dist does not change while running). A load page-cache hit is in the 4–9 ns range.
- OpenAPI generation is about 18 µs for a 12-row table, negligible as build-time processing.

### Builds and output

- The breakdown of an examples/basic build (cold, about 1.4 s): image generation about 600 ms, process startup about 410 ms (of which loading vite-plus about 290 ms), up to three Vite builds totaling about 190 ms, loading the generated server about 110 ms. Bundler invocations are not dominant.
- Image variants are cached in `node_modules/.cache/kamski/images/`; a warm rebuild is about 650 ms (the output is byte-identical to a cold build). The cache is not used for user-provided transformers or for apps without node_modules.
- Client output is minified with rolldown's `output.minify` (because in a lib-format build `build.minify` does not take effect). examples/basic's client JS is about 31 KB (about 12 KB gzipped). Server-side output is not minified: readability of stack traces is preferred over byte count.

## Remaining bottlenecks

- Cold-build image conversion (about 600 ms) and vite-plus/config loading (about 290 ms). Making image conversion faster would require codecs with native dependencies; at present the cache substitutes for it.
- The cost of WebCrypto signing itself, and its first-time initialization, remain on the platform side as long as the Web-standard crypto API is used.

## Optimizations not taken

- Minifying server output: readability is preferred.
- Applying `moduleSideEffects: false` across the board: it risks dropping side effects of dependency packages, so it is limited to the framework's own modules.
- Removing the integrated handler's double URL parse: measured at about 0.1–0.2 µs, which does not justify changing the generated entry's contract.
