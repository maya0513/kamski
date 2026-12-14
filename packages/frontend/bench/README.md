# Benchmarks

Run with `vp run bench` (or `node bench/<name>.bench.ts`). The runner is [mitata](https://github.com/evanwashere/mitata). The bench targets are decided from the processing the framework actually performs per request / per page.

- **router** — pattern matching is on the path of every dynamic request. Includes a full match containing a rest segment, the pass-through case for broken % encodings, and scale cases (502 and 5,002 routes: last static hit, param after the statics, and miss)
- **client route table** — in the router bench file: matching a click, prefetch hover, or popstate against the generated route table, with and without a locale prefix
- **serializer** — every island's props pass through this twice (encoded on the server, decoded in the browser)
- **render** — SSR is the product itself. The baseline is plain `preact-render-to-string`, so the framework's addition is visible
- **runtime** — each stage of one request through the integrated handler (backend table lookup → static resolution → dynamic page rendering). Static resolution uses an in-memory stub, so only the core's addition is seen
- **page-cache** — looks at the cost of a load page's explicit cache lookup and of the safety-side rule (checking the authentication headers)
- **page-cache-store** — get (hit/miss), set (overwrite, 1 tag), and a set + invalidateTags cycle (1 tagged entry) for the memory, SQLite (temp file), KV, and D1 page-cache stores, each populated with 1,000 entries of about 2 KB. KV runs against an in-memory fake of the namespace and D1 against the test suite's `node:sqlite` compatibility layer (`test/d1-compat.ts`), so those two numbers cover the framework-side serialization and query shape, not the real bindings' network cost. invalidateTags is measured as a set + invalidateTags cycle because mitata batches fast functions, so a bare invalidateTags would turn into invalidating a missing tag after the first iteration; invalidateTags alone is approximately the cycle minus the set measured in the same run
- **stream** — streaming SSR: time to the shell (first chunk of `renderPageStream`, first read of `streamDocumentResponse`) and total time, for a page with 10 already-resolved `AsyncBoundary` tasks and for a plain page, against `renderPageResolved`
- **cloudflare** — looks at one fetch request through the Workers adapter. The real ASSETS is a binding outside the isolate; here an in-memory stub is used so only the core's and adapter's additions are seen

The current performance characteristics and measurement method are in `docs/performance.md`. On a shared machine the numbers swing by about ±50% per run, so compare by order of magnitude and shape, not by decimals.
