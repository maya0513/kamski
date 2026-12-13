# Performance characteristics and how they are measured

kamski's current performance characteristics, and how they are measured. The numbers below are the baseline measured on 2026-12-11 (see "Baseline measurement record") plus the first, second, and third tuning rounds measured the same day, the fourth round measured 2026-12-11 to 2026-12-12, the fifth, sixth, and seventh rounds measured 2026-12-12, the eighth round measured 2026-12-12 to 2026-12-13, the ninth round measured 2026-12-13, and the tenth round measured 2026-12-13 (see "Tuning round 1 record", "Tuning round 2 record", "Tuning round 3 record", "Tuning round 4 record", "Tuning round 5 record", "Tuning round 6 record", "Tuning round 7 record", "Tuning round 8 record", "Tuning round 9 record", and "Tuning round 10 record"), they are single-machine development-time numbers and are not a CI gate.

## Measurement method and cautions

- The microbenchmarks use mitata and live in each package's `bench/` directory (core, backend, frontend, cli). Running `pnpm bench` at the repository root runs all four packages' benches. What each bench covers is in each package's `bench/README.md`. The bench tasks run through `vp run`, which caches task results, so a repeated `pnpm bench` can replay earlier bench output instead of measuring again; recorded runs in round 8 invoke each bench file directly with `node bench/<name>.bench.ts`.
- On this machine the CPU clock varies in the 0.85–3.0 GHz range, and absolute values move substantially with whether other work runs in parallel. Treat absolute values as a guide to "order of magnitude and shape", and judge the effect of a change by the ratio of an A/B taken close together, before and after. Without a warm-up load the first bench in a run measures at about 1.3 GHz and the rest at about 3.0 GHz, so the baseline run below starts with a 20-second busy loop.
- mitata's group comparisons can manufacture apparent differences through bias in the groups' execution order. For close comparisons, interleaved-block measurement, running the two variants in alternating blocks, is used alongside. The same bias applies to process-level A/B across commits: a fixed old-then-new order manufactured a +28% difference on an untouched path in round 3, so process-level comparisons alternate which side runs first per round (ABBA ordering), and an in-process interleaved harness is used to confirm.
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

## Tuning round 1 record (2026-12-11)

After the first refactoring round, the full bench suite was re-run at commit `58fc1ec` (11:01–11:04 JST, same method and warm-up as the baseline, clock estimate about 3.02 GHz): every case was within run-to-run noise of the baseline, so the refactoring caused no measurable regression. Each tuning change below was adopted only after an interleaved-block A/B against the previous implementation; the final column is the full bench suite re-run after tuning (11:25–11:28 JST, clock estimate about 3.02–3.03 GHz). Absolute values move with machine state, so the A/B ratios are the evidence and the before/after bench values are the record.

| Change | Interleaved A/B | Bench before → after |
| --- | --- | --- |
| Page-cache SQLite `set` (expiry index, targeted tag sweep) | 1,356 → 48 µs median (set, 1,000 entries) | 921 → 34 µs; set + invalidateTags 1.20 ms → 97 µs |
| Page-cache D1 `set` (same query shape) | same SQL A/B as SQLite | 362 → 125 µs; cycle 601 → 196 µs |
| Session SQLite / D1 `set` (expiry index) | 131 → 50 µs median (SQLite set) | SQLite 57 → 20 µs; D1 95 → 53 µs |
| Page router first-segment index | last of 5,002: 178 → 0.73 µs; miss 49 → 0.20 µs | last 191 → 0.22 µs; miss 48 → 0.15 µs; 45-route static 0.77 → 0.81 µs |
| Memory session `set` (sweep only when earliest expiry passed) | 7.38 → 0.29 µs | 8.01 → 0.22 µs |
| Memory page-cache tag index | set + invalidateTags cycle 18.1 → 3.3 µs; set alone 0.20 → 0.31 µs | cycle 18.6 → 3.3 µs; set 0.21 → 0.47 µs |
| Serializer tuple encoding | round-trip 81 → 55 µs; encoded size 5,061 → 3,005 B | serialize 34 → 32 µs; deserialize 53 → 33 µs; round-trip 90 → 67 µs |
| SSE single-line format fast path + typed direct pull | `sseResponse` 187 → 164 µs per 100; typed shape 355 → 301 µs per 100 | format 0.12 → 0.02 µs; untyped 187 → 163 µs; typed 253 → 208 µs; direct enqueue 64 → 41 µs |
| Streaming settled-boundary queue + head/shell join | stream total 189 → 164 µs; document total 113 → 103 µs (drain harness) | stream total 110 → 82 µs; document total 150 → 116 µs |
| Signals runtime loaded only for signal props | articles initial JS 26,998 B → 19,520 B (lazy signals chunk 7,933 B excluded) | see dogfooding table below |

Semantic changes made for these numbers, stated plainly:

- Page-cache orphan tag rows (tag rows whose entry is gone) are swept once when the store opens (SQLite) or on first use (D1), not on every `set`/`invalidateTags`. Framework operations now maintain the invariant transactionally, so orphans can only come from a pre-existing database or external writes; those are cleaned at open, and an orphan created externally while the store is open remains until reopen or until its tag is invalidated or its key is re-set. It does not affect `get` correctness. Schema version for `page_cache` and `sessions` is now 2 (expiry index migration).
- The serializer emits a tuple encoding (`["obj", id, [[key, value], ...]]`) instead of the object-tagged encoding. `deserialize` still accepts the previous format, so cached pages rendered before the change keep hydrating.
- `deserialize` no longer creates signals by itself: a signal node requires the `createSignal` option and otherwise throws `SignalDeserializeError`. `mountIslands` catches that and dynamically imports `@preact/signals`, so the signals runtime (about 7.9 KB raw, 3.0 KB gzip per app) is a lazy chunk unless an island's props contain a signal or an island imports signals itself. This is a breaking change to the internal `deserialize` contract, taken because every app was paying for the signals runtime in its initial bundle.
- Streaming patch chunks are yielded in boundary completion order. Previously the first settled boundary was followed by a drain of already-settled boundaries in registration order; patch chunks are id-addressed, so the applied result is the same.
- The memory page-cache indexes tags as they are at `set` time; mutating a tags array after `set` no longer changes what `invalidateTags` matches.

Trials that were measured and not adopted:

- SSE pull batching (probing for already-available events and enqueueing them together, with the pending `next()` correctly retained): 187 → 230 µs per 100 events. The race probe per event costs more than the pull it saves. Raising the stream `highWaterMark` to 16 was likewise flat (187 → 190 µs).
- Streaming document batch probing and `highWaterMark` 16: flat (122.5 → 122.4 / 121.1 µs in the harness). Only joining the already-available head and shell into one chunk was kept.
- Progressive image resizing (each variant resized from the next-larger variant instead of the original): isolated resize of a 1600×900 image improved 18–26% with PSNR 44.8 dB or better against direct resizing, but interleaved cold builds of catalog showed no gain beyond run-to-run variance (11.7 / 12.1 s direct vs 11.8 s progressive, with other runs at 11.3–13.9 s), so it was reverted rather than trade output quality for an unproven gain.
- Serializer loop-based encoding and array-based refs without the format change: within noise (serialize 26.1 → 26.4 µs). Profiling showed `JSON.parse` alone was 46 of the 53 µs deserialize, which is why the format changed instead.

Dogfooding apps after tuning (2026-12-11 11:29 JST, same method as the baseline; client JS is still every `.js` file under `dist/assets/`, which now includes the lazy signals chunk of about 7.9 KB raw / 3.0 KB gzip that is not part of the initial loader path unless signal props or a signals-importing island need it). Dev headers is process start to the first HTTP 200 headers; dev full also reads the body to the end, which for `live` includes its intentional 600 ms roster section (see below).

| App | Client JS | Client JS (gzip) | Build cold | Build warm | Dev headers (2 runs) | Dev full (2 runs) |
| --- | --- | --- | --- | --- | --- | --- |
| admin | 35,727 B | 14,096 B | 0.78 s | 0.75 s | 0.72 / 0.78 s | 0.72 / 0.78 s |
| articles | 27,453 B | 11,048 B | 4.52 s | 0.57 s | 0.57 / 0.78 s | 0.57 / 0.78 s |
| catalog | 34,236 B | 13,456 B | 11.33 s | 0.44 s | 0.46 / 0.45 s | 0.46 / 0.45 s |
| live | 33,770 B | 13,839 B | 0.64 s | 0.67 s | 0.70 / 0.71 s | 1.28 / 1.30 s |
| shop | 36,849 B | 14,787 B | 8.25 s | 0.49 s | 0.48 / 0.58 s | 0.48 / 0.58 s |
| upload | 35,555 B | 14,095 B | 5.27 s | 0.55 s | 0.49 / 0.69 s | 0.49 / 0.69 s |

Cold-build times for the image apps vary widely between runs on this machine (catalog measured 11.3–13.9 s across repeated cold builds in this round, against 8.89 s in the baseline; shop and upload each measured both near and well above their baseline in adjacent runs). No framework change in this round touches image conversion after the progressive-resize revert, and warm builds are unchanged, so this is recorded as machine-state variance rather than a regression; it also means a cold-build improvement would need interleaved A/B builds to prove, as the progressive-resize trial showed.

The `live` dev startup question is resolved as app-side: listening takes 0.69–0.73 s and the first 200 headers arrive at 0.80–0.86 s, in line with the other apps; the remaining about 0.6 s to full body is the roster section's intentional 600 ms sleep streaming in. No framework change was made for it.

## Tuning round 2 record (2026-12-11)

The second round re-inspected the code touched in round 1 (stores, router index, serializer, SSE, streaming, signals lazy loading) and re-examined the remaining candidates. Each tuning change was adopted only after an interleaved-block A/B against the previous implementation, with per-variant warm-up; the final column is the full bench suite re-run after tuning (12:12–12:14 JST, same method and warm-up as the baseline, clock estimate about 3.01–3.03 GHz, load average about 0.5). Cases not listed were within run-to-run noise of the round 1 record.

| Change | Interleaved A/B | Bench before → after |
| --- | --- | --- |
| Serializer inline primitives + date epoch ms | serialize 31.4 → 28.1 µs; deserialize 33.5 → 27.9 µs; round-trip 64.7 → 54.8 µs; encoded size 3,005 → 2,480 B | serialize 32 → 27.8 µs; deserialize 33 → 28.3 µs; round-trip 67 → 56.4 µs |
| Session/page-cache expiry sweep only when due (SQLite + D1) | D1 page-cache set 118 → 56 µs (no-sweep batch; sweep statements alone 46 µs in the compat layer); SQLite page-cache set 34.9 → 29.5 µs; SQLite session set 20.2 → 14.7 µs (transaction alone 16.6 µs) | session set SQLite 20 → 15.7 µs, D1 53 → 30.0 µs; page-cache set SQLite 34 → 29.8 µs, D1 125 → 77.4 µs, D1 set + invalidateTags 196 → 147.7 µs |
| Typed SSE chunk formatted directly | 214.6 → 196.9 µs per 100 events | typed 208 → 193.3 µs; untyped 163 → 158.8 µs |
| Router patterns parsed once when sorting; candidate lists not copied | `createRouter` 45 routes 193 → 34 µs; 5,002 routes 14.78 → 4.97 ms (creation + one match) | match cases unchanged (5,002-route last static 0.21 µs, miss 0.14 µs) |
| Streaming settled queue drained by index | not separately measurable at 10 boundaries; removes the per-round filter and `shift()` | stream total 82 → 81.5 µs; document total 116 → 110.4 µs |

Semantic changes made for these numbers, stated plainly:

- The serializer emits string/number/boolean/null values as plain JSON values instead of tagged tuples, and dates as epoch milliseconds instead of ISO strings. `deserialize` still accepts the previous tuple format and the object-tagged format before it, so cached pages rendered before the change keep hydrating. Serializing an invalid date now throws `SerializeError` instead of the `RangeError` from `Date.prototype.toISOString`, and a legacy payload with an unreadable date string is rejected as invalid instead of producing an invalid `Date`.
- The SQLite and D1 session/page-cache stores track the earliest known expiry (learned at open or first use, maintained on `set`, relearned after a sweep) and run the expiry sweep only when it is due, mirroring the memory session store. An expired row written externally, or by another store instance, may therefore linger until the tracked expiry comes due; `get` still treats it as missing and removes it, so correctness does not depend on the sweep. The SQLite session `set` is now a single transaction. `D1DatabaseLike.batch` now returns the D1 batch result shape (`{ results }[]`) so a sweep batch can carry the earliest-expiry query; this is a breaking type change for hand-written D1 fakes that returned `unknown[]`.
- The memory page-cache snapshots the tags array at `set` time. The tag index was already built from the tags as passed, but the entry kept the caller's array by reference, so mutating it afterwards left stale index entries.
- `createDeferredSessionStore` and `requireWorkerBinding` (backend) replace the lazy-binding boilerplate that the dogfooding workers variants repeated for sessions and page-cache declarations. This is an API addition, not a performance change; error messages and bind-once semantics are unchanged.

Trials that were measured and not adopted:

- Serializer object entries as a JSON record instead of entry pairs: parse alone improved (22.4 → 19.9 µs) but decode iterating `Object.entries` gave it back (round-trip 60.4 µs against 56.0 µs for inline primitives alone). Eliding container ids for unshared containers shrank the payload further (2,480 → 2,097 B with the record form) but the reference-counting pass cost more on serialize than parsing saved (round-trip 69.9 µs). Shorter tag names were not taken: the remaining gain is a few percent of parse time in exchange for a wire form that no longer reads as `["obj", ...]` / `["ref", ...]`.
- SSE producer pump (a `start()` loop respecting `desiredSize`), one-event prefetch in `pull`, and a callback-style `pull`: after per-variant warm-up all measured flat against the current pull (168–172 µs per 100 events for every variant). An apparent pump gain in an earlier harness run was a warm-up artifact. The remaining gap to direct enqueue is platform stream machinery.
- Cold-build image conversion in worker threads: a prototype converting catalog's 14 PNGs took 8.35 s sequentially, 4.83–4.96 s with 4 workers, and 3.64–4.81 s with 8 workers, so the parallelism is real. It was not adopted because the bundled `dist` layout has no stable sibling worker entry for the image code (it lives in a hashed chunk), so a worker would need either an eval-string copy of the codec loading or a new public internal export, plus its own failure and coverage surface — for a cost the image cache already removes on warm builds. Revisit if a stable worker entry appears for another reason.

Dogfooding apps after round 2 (2026-12-11 12:19–12:20 JST, same method as round 1). Client JS is not directly comparable to the round 1 table: that table was measured before the serializer was split into `serializer-format.ts` in a later round 1 fix commit, which grew the client bundle; the only client-relevant round 2 change is the serializer decode path. Cold-build times for the image apps remain within the variance recorded in round 1.

| App | Client JS | Client JS (gzip) | Build cold | Build warm | Dev headers (2 runs) | Dev full (2 runs) |
| --- | --- | --- | --- | --- | --- | --- |
| admin | 38,884 B | 15,461 B | 0.73 s | 0.77 s | 0.78 / 0.78 s | 0.78 / 0.78 s |
| articles | 28,267 B | 11,252 B | 4.53 s | 0.71 s | 0.78 / 0.81 s | 0.78 / 0.81 s |
| catalog | 38,023 B | 14,906 B | 11.62 s | 0.43 s | 0.45 / 0.46 s | 0.45 / 0.46 s |
| live | 37,218 B | 15,608 B | 0.65 s | 0.63 s | 0.73 / 0.72 s | 1.31 / 1.32 s |
| shop | 43,628 B | 17,829 B | 8.44 s | 0.48 s | 0.49 / 0.52 s | 0.49 / 0.52 s |
| upload | 40,360 B | 15,756 B | 5.38 s | 0.52 s | 0.47 / 0.69 s | 0.47 / 0.69 s |

## Tuning round 3 record (2026-12-11)

The third round re-measured after the 53 commits since round 2 (`ca3c6ea..8d898a5`: non-benchmark refactoring, mutation-testing fixes, a whole-codebase refactoring including cycle removal, SQLite PRAGMA consolidation into the driver, wider dev watch scope, and the client entry split). The full bench suite was run at `8d898a5` (22:02–22:05 JST, same method and warm-up as the baseline, clock estimate about 3.01–3.03 GHz, load average about 0.2–1.9, higher than round 2's about 0.5). Most cases were within run-to-run noise of the round 2 record. The cases that looked worse in absolute terms (runtime page/static paths, validator flat object, session profile dispatch) were checked by interleaved A/B against a `ca3c6ea` worktree: validator, session, dispatch, body, router, render, and cloudflare dynamic/404 median ratios were 0.97–1.06 (no regression; the absolute differences were machine state), while the runtime static hit, dynamic page, backend-miss-to-page, and 404 paths measured 7–19% slower and the cloudflare static hit 6% slower.

The cause was the hook-notification unification (`85a0564`): the runtime handler allocated the `produce` and `errorResponse` closures and an async layer per request, and the feed-path check allocated an empty array (`(app.feedPaths ?? []).includes(...)`) on every static hit. The fix (`8e7862d`) hoists both closures to handler construction (`withHooks` now takes `produce(request)`), dispatches directly when no middleware is registered instead of through `applyMiddleware`, and guards the feed-path check without allocating. Hooks and feed paths are still read per request, so semantics are unchanged.

| Change | Interleaved A/B | Bench before → after |
| --- | --- | --- |
| Runtime handler closures hoisted out of the request path | ABBA-ordered A/B against the previous implementation, 6 rounds, median avg ratio: static hit 0.94, dynamic page 0.95, backend miss → page 0.97, 404 0.97, backend endpoint hit 1.01 (control, untouched path), cloudflare 0.99–1.01 | runtime static hit avg 5.20 → 5.33 µs (p75 3.93 → 3.84), dynamic 8.83 → 8.61 (p75 7.80 → 7.38), 404 5.44 → 5.84 (p75 5.43 → 5.23); averages are outlier-skewed, p75 is the comparable figure |

Two measurement notes from this round. First, process-level A/B with a fixed old-then-new order manufactured a +28% difference even on the untouched backend-endpoint-hit path; ABBA ordering (alternating which side runs first per round) and an in-process interleaved harness both put that path at ratio 1.00. Process-level comparisons below use ABBA ordering. Second, in the in-process bench-shaped harness against `ca3c6ea` after the fix, the paths measured: static hit 3.76 → 4.10 µs, backend endpoint hit 5.95 → 5.95 µs, dynamic page 6.58 → 6.32 µs, backend miss → page 6.12 → 6.65 µs, 404 5.18 → 5.21 µs. A residual of about 0.3 µs on the static path is the unified `withHooks` layer itself; removing it would re-duplicate the dev/runtime hook logic that the unification removed, which is not taken at this scale (the same judgment as the double-URL-parse rejection). The final full bench suite after the fix (22:37–22:40 JST, clock estimate about 3.02–3.03 GHz) was within run-to-run noise of round 2 on every case: serializer round-trip 55.4 µs, typed SSE 186.5 µs per 100 events, page-cache set SQLite 30.0 µs / D1 75.9 µs, session set SQLite 15.8 µs / D1 28.1 µs, router last static at 5,002 routes 0.23 µs.

Client bundle grew since round 2: +1,217 B raw / about +360 B gzip for the island apps, +462 B / +132 B for articles. Chunk-by-chunk comparison against a `ca3c6ea` build of admin shows the whole growth is in the shared client chunk (13,311 → 14,528 B) and is the validation/island diagnostics added in `0e24bc9` (typed API errors with issue context, island hydrate-trigger and props-deserialization diagnostics) plus explicit client exports. That is intentional error-context code, not duplication, and is recorded as a feature cost rather than tuned away.

Candidates re-evaluated and not adopted this round:

- Cold-build image conversion in worker threads: an explicit `./internal` export now exists (`88890eb`), but it carries no image-conversion entry, so there is still no stable sibling worker entry in the bundled `dist` layout; adopting parallelism still needs a new internal export plus its failure and coverage surface. Cold builds are the same shape as round 2 (catalog 12.01 s against 11.62 s) and the image cache still removes the cost on warm builds, so the revisit conditions (a stable worker entry appearing for another reason, or cold builds becoming a measured pain) are still not met.
- Typed SSE invalid-event cost (337.6 µs per 100 dropped events): assembling the `SseEventValidationError` with its issues is the diagnostic contract of `onInvalidEvent`, not overhead to skip.
- Serializer `JSON.parse` share, SSE pull machinery, D1 compat-layer set cost, and memory page-cache set index maintenance: unchanged since round 2, no revisit trigger met (no real-D1 measurement available).

Dogfooding apps after round 3 (2026-12-11 22:33–22:34 JST, same method as round 1). Dev startup shows no regression from the wider dev watch scope; cold-build times for the image apps remain within the variance recorded in round 1.

| App | Client JS | Client JS (gzip) | Build cold | Build warm | Dev headers (2 runs) | Dev full (2 runs) |
| --- | --- | --- | --- | --- | --- | --- |
| admin | 40,101 B | 15,823 B | 0.46 s | 0.47 s | 0.47 / 0.62 s | 0.47 / 0.62 s |
| articles | 28,729 B | 11,384 B | 4.57 s | 0.72 s | 0.79 / 0.85 s | 0.79 / 0.85 s |
| catalog | 39,240 B | 15,266 B | 12.01 s | 0.44 s | 0.44 / 0.60 s | 0.44 / 0.60 s |
| live | 38,429 B | 15,990 B | 0.60 s | 0.63 s | 0.75 / 0.73 s | 1.34 / 1.32 s |
| shop | 44,845 B | 18,187 B | 8.66 s | 0.50 s | 0.50 / 0.83 s | 0.50 / 0.83 s |
| upload | 41,577 B | 16,125 B | 5.29 s | 0.74 s | 0.73 / 0.80 s | 0.73 / 0.80 s |

## Tuning round 4 record (2026-12-11 to 2026-12-12)

The fourth round profiled the dispatch path end to end and the SSR path's allocation behaviour, then removed incidental costs only: allocations, duplicate parsing, unnecessary async layers and closures, and copies. Declaration validation, output validation with key stripping, hooks semantics, and diagnostics are unchanged. Conditions: development ThinkPad, Node v26.15.0, starting commit `d842810`, no other heavy work in parallel during measurement. Component shapes were measured with a scratch harness outside the repository (4-second busy warm-up, JIT warm-up, then 7 blocks; medians reported), and every adopted change was judged by ABBA-ordered process A/B against a `d842810` worktree, with in-process interleaved confirmation where the process-level noise (about ±3% on identical code after warm-up) was too large. HTTP end-to-end numbers are not used for these small differences, per the method above.

### Breakdown before the round

API path, scratch medians in µs per operation. A small validated POST dispatch including a fresh `Request` measured about 13.0 µs; a GET with a requirement, params, and output key stripping about 6.6 µs; a dispatch miss about 0.63 µs.

| Part | µs |
| --- | --- |
| Fresh POST `Request` construction | 3.0 |
| `new URL(request.url)` | 0.30 |
| Path split / candidate match | 0.19 / 0.30 |
| Declaration checks repeated per request (params + requirement dependencies) | 0.13 + 0.16 |
| Body read of a small JSON body, including fresh `Request` | 7.3 |
| `JSON.parse` of the small body | 0.39 |
| Input body validation | 0.25 |
| Output validation + key stripping | 0.34 |
| JSON `Response` creation | 2.5 |
| Request snapshot for hooks | 0.50 |
| Node adapter `toFetchRequest` GET (mock) | 2.9 |
| Node adapter `sendFetchResponse` JSON (mock, including response creation) | 4.4 |

The small-POST body path was dominated by platform `Request`/body-stream machinery plus framework copies and re-encoding, not by JSON parsing or validation. Declaration checks were repeated on every request even though endpoint construction already asserts them.

SSR path, scratch shape: 20 list items, 3 signal-using Counter islands, a trivial load, one layout, a backend miss before the page, and a static-resolver miss. The full runtime path measured about 30.7 µs; a middleware passthrough about 30.2 µs; with hook callbacks about 32.6 µs; an API hit through the same runtime about 6.5 µs; a 404 about 5.3 µs.

| Part | µs |
| --- | --- |
| Preact `renderToString`, plain 20 paragraphs | 5.9 |
| `renderPage`, plain | 7.4 |
| `renderPage`, 3 islands + 20 items | 15.8 |
| `renderPageResolved`, same shape | 17.1 |
| Document assembly from a pre-rendered page with islands | 2.0 |
| Island props serialization, flat `{initial: 1}` | 0.34 |
| Island props serialization, `{title, items[20]}` | 1.1 |
| `new Response(html)` for about 1.5 KB | 2.3 |
| Layout pattern selection, 2 layouts | 0.46 |
| Router match, param route | 0.29 |

An inspector CPU profile (self-time shape only; the profiler inflated absolute times roughly sevenfold, and its heap-sampling numbers were discarded as distorted) put Preact rendering at about 21–27% of SSR self-time, GC at about 14–15%, signals at about 7–10%, document assembly at about 4%, and the serializer at about 5%. On the API POST path GC was about 15% of self-time, with body reading, dispatch layers, undici body extraction, and `Request`/`Headers` construction each at a few percent. Three Preact context providers cost about 20% on a plain 20-paragraph render (about 1 µs in that harness); combining them into one context was not adopted this round because of the import-cycle and semantics surface (the image context's throw-versus-fallback behaviour differs), and is recorded as a candidate below.

### Allocation and GC findings

`--trace-gc` runs (8 rounds × 3,000 operations after 3,000 warm-up operations) show SSR allocating and promoting far more than the API path. In the full SSR shape there were 301 scavenges totalling 179 ms, the heap repeatedly grew to about 108 MB before a major GC dropped it to about 13–15 MB, and scavenge cost rose from about 0.13–0.15 ms early in the run to about 2.8–3.2 ms as the heap grew. A plain 20-paragraph resolved render showed the same pattern (570 scavenges, 129 ms, heap to about 106 MB). The API POST shape had 601 scavenges totalling 66 ms with the heap reaching only about 38 MB. Heap-used deltas implied roughly 7.5–15 KB of garbage/promotion per SSR operation in that shape, as an approximation.

This makes GC pressure a plausible contributor to SSR run-to-run variance and to a second measurement round measuring slower than the first: the longer a process renders, the larger the heap it scavenges, until a major GC resets it. It is not proven to be the sole cause; clock and JIT ramp strongly affect sequential rounds as well (early rounds in the same harness descended from about 110 µs to about 40 µs per operation). A larger semi-space (`--max-semi-space-size=64`) steadied later rounds in one diagnostic run, which supports the GC explanation, but that is a deployment flag, not a framework change. The framework-side response is to cut the allocation it controls; Preact/signals VNode and tree allocation dominates what remains.

### Adopted changes

Backend (`61aa585`, `f5e5190`):

- Body reading is a reader loop that uses a single chunk without a concat copy, shares one `TextDecoder`, checks JSON emptiness with a non-whitespace test instead of `trim()`, and skips the UTF-8 re-encode length check when the decoded text cannot exceed the limit (`text.length * 3 <= limit`); the exact check still runs near the limit, so a body whose invalid UTF-8 expands to U+FFFD past the limit is still rejected, and a legitimately encoded U+FFFD at exactly the limit is still accepted. Multipart reconstruction uses a plain headers object.
- Dispatch collapses three async layers into two, memoizes declaration validation per endpoint identity (forged endpoints are still checked on first dispatch; entry-auth mismatch is still checked per request), allocates the requirement-values map and issue lists only when needed, hoists frozen issue paths, and creates the SSE invalid-event closure only for SSE output. `notifyResponse` returns before snapshotting when no `onResponse` is registered (pay-as-you-go; no standalone win is claimed for it, the isolated ratio was 1.01).
- `json()` builds the response manually instead of `Response.json` (in-process ratio 0.91). The validator allocates issue lists lazily and shares a frozen empty path; queued cookies share a frozen empty array.
- Endpoint handlers and requirement resolvers are no longer wrapped in async functions; dispatch already awaits them inside its try/catch, so sync returns and sync throws behave the same through dispatch. Direct callers of `endpoint.handler` / `requirement.resolve` now see the sync value or throw instead of a promise.
- The Node adapter builds a plain headers record (skipping `undefined` values, which the previous code would have sent as the string `"undefined"`, and joining array values with `", "`), passes a single body chunk through without `Buffer.concat`, and only calls `getSetCookie()` when a set-cookie header was seen during header iteration. In-process ratios: `toFetchRequest` GET 0.95, POST 0.95, `sendFetchResponse` 0.99 (allocation reduction; no time win claimed).

Frontend (`0749b1f`, `de00789`):

- Document assembly is string concatenation instead of line arrays and joins, with byte-identical output; escaping skips the replace chain when no special character is present, and the payload `</` escape runs only when the payload contains `</`.
- Islands avoid the props spread-and-delete copy when there is no `children` prop, precompute the trigger string at definition time, and the collector returns the already-allocated instance instead of a second object.
- The serializer has a flat plain-object fast path (all values primitive) that builds the encoded form directly and falls back to the general encoder otherwise, including for `-0`, `NaN`, infinities, and depth limits.
- The page router answers exact canonical static routes from a map (non-canonical patterns such as a trailing slash keep table priority, and percent-encoded pathnames fall through to the general match), and layout-pattern selection caches sorted depths per layout table.
- `renderPageResolved` returns the shell directly when no async boundary was registered, and shares an empty image manifest.
- The runtime avoids options-object spreads per request, page/redirect/not-found/error outcomes and static cache hits/misses return synchronously instead of allocating a promise. Hooks and feed paths are still read per request.

| Path | Before → after (µs, ABBA medians) | Ratio |
| --- | --- | --- |
| API POST dispatch, fresh `Request` | 13.5 → 11.1 | 0.82 |
| API GET dispatch, requirement + stripping | 5.4 → 4.6 | 0.85 |
| API GET `/health` dispatch | 4.0 → 3.7 | 0.92 |
| API dispatch with hook callbacks | 4.8 → 4.5 | 0.94 |
| Document assembly, islands + meta | 2.9 → 1.6 | 0.56 |
| Island props serialization, flat | 0.42 → 0.27 | 0.65 |
| Router match, exact static | 0.32 → 0.15 | 0.48 |
| Layout pattern selection | 0.62 → 0.23 | 0.36 |
| Render, 3 islands + 20 items | 20.4 → 20.1 | 0.98 |
| Full SSR runtime path | 35.8 → 33.2 | 0.93 |
| SSR 404 through the runtime | 5.0 → 4.9 | 0.97 |

Before/after pairs are medians of ABBA rounds against `d842810`; the API rows were measured after the first backend commit and the SSR rows after all four commits, so they include the accumulated changes on each path rather than a single commit. The body-read prototype alone measured ratio 0.78 in-process, which is where most of the API POST gain comes from.

### Trials not adopted

- Manual query-string parsing instead of `url.searchParams`: ratio 7.9, far slower; undici's iteration is fast once the `URL` exists.
- Sending responses via `arrayBuffer()` + `res.end` (ratio 1.35) or `text()` + `res.end` (ratio 1.26): both slower than the reader loop.
- Reading request bodies with `request.text()` or `arrayBuffer()` + decode instead of the capped reader loop: the reader loop was faster (0.78) and preserves the size-cap semantics; `arrayBuffer()` measured 1.00 against the old code.
- A general serializer string-builder: 0.94 on a flat object but 1.08 on a rich payload and 1.40 on `{title, items[20]}`; only the flat-object fast path was kept.
- `sendFetchResponse` with a `headers.has("set-cookie")` probe and `forEach` iteration: 1.03–1.04, slower; the adopted form tracks set-cookie during the existing iteration.
- Combining the island/image/async contexts into one provider: about 1 µs on a plain render, but it needs a new context module to avoid import cycles and changes the image context's throw-versus-fallback surface; deferred, recorded as a candidate.
- Manual pathname parsing instead of `new URL(request.url)` in the runtime: URL normalization, dot segments, and percent-encoding make the semantics risky for about 0.3 µs; not taken, the same judgment as the double-URL-parse rejection.
- Collapsing the generated entry's async layers (`executeBackend`, `runLoad`, `outcomeToResult`, `renderOne`) and caching dispatch options in generated code: snapshot and fixture surface is large relative to the measured layer cost (about 0.07 µs per layer in isolation); not taken this round.

## Tuning round 5 record (2026-12-12)

The fifth round reduced client JavaScript on the initial load path. Conditions: development ThinkPad, Node v26.15.0, starting commit `b51ae37`. Sizes are minified bytes from production `kamski build` output; gzip is zlib level 9 applied per file and summed over the files in the measured set. "Initial JS" for the scratch app is the loader entry, its transitive static imports, and the one island module (a `load`-trigger counter using `useState`), because that island is fetched to hydrate the first page. For dogfooding apps it is the loader entry plus its transitive static imports only, so island modules and lazy chunks are excluded and the number is comparable across apps. The scratch app lives outside the repository and contains one route and one counter island with no endpoints, forms, or client navigation.

Before this round the scratch initial JS was 21,285 B raw / 8,986 B gzip, composed of preact core plus hooks (13,839 / 5,742), the serializer decode path including the legacy object-tagged format and the server-side `defineIsland` wrapper (4,064 / 1,544), the island loader (2,790 / 1,284), and the counter module including its own copy of the JSX runtime (592 / 416). The signals runtime was already a lazy chunk (7,938 / 3,013) and stays one. Form, API client, navigation, and shared-state code were absent from the scratch bundle, but not from dogfooding initial JS: the client entry was packed as a single module, so when the loader entry and an island entry imported different exports from it, the whole module landed in the shared chunk. A dogfooding loader therefore pulled in API client, form, navigation, and shared-state code (a shared chunk of about 14.5 KB raw) even on pages whose islands use none of it, and the loader also side-effect-imported preact hooks through the island trigger parser's module.

Changes adopted, in order:

- Client features (islands, navigation, API client, form, shared state) are separate pack entries, and the generated loader imports the islands and navigation entries directly instead of the client barrel. Unused features now stay out of the loader's static graph; an island that uses the API client or form controls loads that code with its own module instead of through the initial chunk.
- The legacy object-tagged serializer format is a lazy chunk, loaded only when an island's props actually use it. Current-format and previous tuple-format props decode on the initial path as before, and `deserialize` keeps accepting every format it accepted before. Error context is unchanged: failures still name the island and keep the original error as `cause`.
- Deferred hydration triggers (`idle`, `visible`, `media`) load their scheduler as a lazy chunk (484 B raw / 301 B gzip) only when a page has such an island. `load` and `only` islands schedule immediately as before, and the exported `scheduleHydration` keeps its synchronous contract.
- Island bundles resolve `@kamski-js/frontend` to a client-only entry whose `defineIsland` keeps the definition and renders the component directly, instead of shipping the server-side collector wrapper. The other index exports are re-exported unchanged, so island code importing them behaves as before.
- Client JSX resolves `preact/jsx-runtime` to a small shim over preact's `h`, removing the duplicated vnode factory from island modules. Key, ref, children, and `Fragment` handling are covered by tests; the precompile helpers (`jsxTemplate`, `jsxAttr`, `jsxEscape`) are not provided by the shim.
- The hydrate-trigger parser moved to a module with no preact imports, so the loader no longer side-effect-imports preact hooks. Hooks load with islands that use them.
- The loader, serializer decode, trigger parser, and preact core are grouped into one shared chunk. Splitting them into separate small chunks measured worse on gzip (the legacy-format split alone was raw −457 B but gzip +53 B before grouping), so the grouping is what makes the lazy splits pay. This also reduces the initial request count: the scratch app went from four initial files to three, and dogfooding loaders from three files to two.

Scratch app after this round: 18,796 B raw / 7,945 B gzip initial JS (−2,489 B raw, −1,041 B gzip), composed of the grouped loader plus preact core chunk (15,963 / 6,495), preact hooks (2,357 / 1,078), the counter module (425 / 301), and the loader entry stub (51 / 71). Lazy chunks not in the initial set: legacy serializer format 1,095 / 520, deferred-trigger scheduler 484 / 301, signals 7,972 / 3,030.

Dogfooding initial JS (loader entry plus transitive static imports):

| App | Before raw | Before gzip | After raw | After gzip |
| --- | --- | --- | --- | --- |
| admin | 28,633 B | 11,113 B | 17,395 B | 7,270 B |
| articles | 20,796 B | 8,371 B | 17,395 B | 7,266 B |
| catalog | 28,365 B | 11,017 B | 17,395 B | 7,266 B |
| live | 27,195 B | 10,918 B | 16,014 B | 6,565 B |
| shop | 28,860 B | 11,202 B | 17,395 B | 7,266 B |
| upload | 28,633 B | 11,113 B | 17,395 B | 7,270 B |

The remaining difference between live and the other apps is client navigation, which the other five enable and live does not; that code is in the loader entry because click interception has to be installed before the first click. Total client JS across all chunks is roughly unchanged (for example shop 44,879 → 43,875 B raw summed over every asset): the round mostly moves code off the initial path rather than deleting it, so pages pay for API client, form, hooks, signals, legacy props, and deferred triggers only when an island actually needs them. The trade-off is extra requests on those paths: a page with legacy-format props, deferred triggers, or signal props fetches one additional small chunk before those islands hydrate, and navigation remount fallback for a broken legacy-props island now waits for that chunk load. Island modules that use the API client or form controls are larger than before because that code is no longer shared through the initial chunk; it is fetched once with the first such island and cached afterwards.

Trials measured and not adopted:

- Grouping every framework client module with rolldown's `entriesAware` code splitting: initial gzip got worse (catalog 9,127 → 9,563 B at that point in the round) because small subgroups were duplicated rather than merged.
- Grouping the loader modules with recursive dependency inclusion: preact, hooks, and the legacy format were all pulled back into the initial chunk, defeating the lazy splits. The adopted grouping disables recursive inclusion and names preact core explicitly.
- Rewriting serializer validation helpers in ternary form with a shared throw helper and a special-number table: raw −8 B on the loader chunk but gzip +26 B; reverted.
- Extra minifier compress passes: the option shape tried produced effectively unminified output, so no conclusion was drawn and the default minifier settings stay.

## Tuning round 6 record (2026-12-12)

The sixth round measured server cold start and memory, then removed the build toolchain from the serving process. Conditions: development ThinkPad, Node v26.15.0, starting commit `05d1c56`, no other heavy work in parallel during measurement. The shape is the shop dogfooding app's production build (SSR pages, endpoints, SQLite session and page-cache stores, images, OpenAPI), driven by a scratch harness outside the repository: process spawn to the first HTTP 200 on `/`, RSS from `/proc`, and in-process phase timings. Process-level comparisons use ABBA ordering with medians, per the method above; the CPU governor is `powersave` and observed core clocks ranged from about 0.4 to 3.16 GHz, which is the dominant variance source (the same entry import measured 46 ms at a warm clock and 86–91 ms at a cool one, and an empty Node process took 40 ms wall warm against 80 ms cool).

### Breakdown before the round

`kamski start` ran a full `buildApp` in the serving process before listening. Warm-clock in-process phases for shop:

| Phase | Time |
| --- | --- |
| Node spawn and initialization (empty script wall) | about 38 ms |
| CLI module import | 5.4 ms |
| `@kamski-js/frontend/node` import | 45–46 ms |
| `buildApp` inside `startServer` | 435–449 ms |
| Generated server entry import alone | 46 ms |
| `getCtx` (ctx creation, store handles) | 0.13 ms |
| First static / SSR / API response after listen (in-process client) | 22 / 4–5 / 2.4 ms |

The server-module import is mostly platform cost: a first `node:http` import measured 40–60 ms depending on clock, while the framework build chunk graph added about 7 ms in a cumulative import probe. Route-table construction, ctx creation, and store opening are inside the entry import and `getCtx` and are negligible next to the build. A CPU profile of `buildApp` (648 ms of samples) put about 154 ms in idle time waiting on native bundler threads and I/O, 97 ms in compiling the toolchain's own JavaScript, and 20 ms in GC; importing `vite-plus` alone took 117 ms and added about 33 MB of RSS immediately.

Memory before the round, shop: idle RSS after listen 276–281 MB with `heapUsed` about 23 MB, `heapTotal` about 36 MB, and `external` 6.4 MB, so roughly 215 MB was native build-toolchain memory retained by the serving process, not JavaScript heap. After 3,000 mixed requests (SSR, API, static; concurrency 20, external client) RSS was about 231 MB; with the load client in the same process it was 267 MB, `heapUsed` 43.5 MB dropping to 21.1 MB after a forced GC while `heapTotal` stayed near 100 MB.

The generated server entry was 226,352 B for shop. Its largest module was `marked` at 72,785 B (32%) even though shop has no markdown pages: the generated entry imported `markdownRoute` from the framework internal entry unconditionally, and that entry inlined the markdown module with a top-level `marked` import, so tree-shaking could not drop it. The backend dispatch and index chunks were about 54 KB combined, client API and form code pulled in through islands 11.4 KB, and the image manifest 4.9 KB.

### Adopted changes

- `kamski start` serves the last build instead of rebuilding (`e8134ed`). `buildApp` writes `.kamski/build-manifest.json` with the resolved config, feed paths, page patterns, and error/notfound presence; start (Node and Bun) loads that manifest plus the generated server entry only, so the serving process never imports the build graph or `vite-plus`. Without usable build output — manifest missing, unreadable, malformed, of an unsupported version, with an invalid config, or with the server entry missing — start fails immediately and names the remedy (`run \`kamski build\` first`) instead of serving something stale or partial. The trade-off is explicit: start no longer reflects source or config changes that have not been built, exactly as the static output in `dist` already behaved; the build cost is paid once at build time. A freshness-fingerprint variant that rebuilds only when inputs look changed was not adopted: sound invalidation would have to cover arbitrary imports outside the app root, environment variables read by config, and dependency contents, and a heuristic miss would silently serve a stale app. The explicit build contract has no such surface.
- `marked` stays out of server entries without markdown pages (`cfc57ca`). Markdown is its own pack entry, the internal entry no longer re-exports `markdownRoute`, and the generated entry imports it only when a markdown page exists. Apps with markdown pages keep the same route synthesis.
- The CLI loads the project scaffold only for `kamski new` (`55a0991`), like the dev, start, and build entries already did. CLI module import dropped from 5.4 ms to 3.8 ms at a warm clock.

Server entry sizes before and after, all dogfooding apps:

| App | Before | After |
| --- | --- | --- |
| articles | 127,002 B | 127,043 B |
| catalog | 193,937 B | 121,899 B |
| shop | 226,352 B | 153,433 B |
| live | 186,715 B | 114,683 B |
| upload | 195,715 B | 123,672 B |
| admin | 210,855 B | 138,822 B |

Articles keeps `marked` because it has markdown pages; every other app drops about 72 KB. Shop's entry import dropped from 46 ms to 35–37 ms at a warm clock.

### Before and after

ABBA process-level comparison, shop, spawn to first HTTP 200 on `/`, six runs per side. The old side is a scratch process that builds and then starts in the same process, as `kamski start` did before, but with the current entry (already without `marked`), so it is slightly faster than the true before state and the comparison is conservative:

| Side | Median to first response | Range | Median idle RSS |
| --- | --- | --- | --- |
| Build-then-start in one process | 741 ms | 539–785 ms | 271.7 MB |
| `kamski start` on the last build | 197 ms | 119–217 ms | 72.6 MB |

In-process after the round: server-module import 42–48 ms (still dominated by `node:http`), `startServer` itself 24–26 ms (manifest read, entry import, listen), listening at 66–70 ms from script start with RSS 69–70 MB and `heapUsed` 10.5 MB. First-response times after listen are unchanged in shape (static about 25 ms including in-process fetch initialization, SSR about 7 ms, API about 2.5 ms).

Under the same 3,000-request external load, idle RSS of about 72 MB rose to 143–149 MB after load and stayed there after 2 s idle, against about 231 MB for the build-then-start process. The remaining growth is V8 heap expansion under load, not retained framework data: in-process, `heapTotal` reached about 87 MB after load while `heapUsed` fell from 34.8 MB to 13.4 MB after a forced GC, and the reserved heap pages are not returned to the OS. A larger semi-space remains a deployment flag (`--max-semi-space-size`), as noted in round 4, not a framework change.

### Trials measured and not adopted

- Minifying the server entry: esbuild minification of shop's pre-round entry took it from 226,352 B to 148,205 B (gzip 55,887 B to 44,680 B), and interleaved parse blocks measured about 1.5 ms less parse time (medians 12.5 → 11.0 ms and 8.4 → 6.8 ms per parse in two runs). Process-level import medians were inside clock noise (89.9 ms unminified against 87.5 ms minified at a cool clock). Whitespace-and-syntax-only minification (183,511 B, identifiers kept) parsed about the same as full minification. About 1.5 ms of parse time does not buy back stack-trace readability, so server output stays unminified, now with the size and time measured rather than assumed.
- Node's compile cache (`NODE_COMPILE_CACHE`): entry import medians were about 58 ms with a warm cache against about 70 ms without, at n=6/3 and inside clock noise, and enabling it from the framework would write a cache directory as a side effect of starting. It stays a deployment option.
- Making `openApiDocument` lazy in the generated entry: generation itself measured about 22 µs for a 12-row table in earlier rounds, and the generation code would stay in the bundle either way, so only that execution would move. Not worth changing the entry contract.
- Stubbing client API and form code out of the server bundle: 11.4 KB and roughly 0.5 ms of parse time in shop, against the semantic risk if island code calls those helpers during SSR rendering. Not taken.
- Freshness-fingerprint reuse of the build output, described above: rejected on invalidation soundness, in favor of the explicit build contract.

## Tuning round 7 record (2026-12-12)

The seventh round followed security hardening (`_headers` generation for Workers static assets, session secret rotation through `previousSecrets`, and per-build generation keys for the page cache) and the introduction of Playwright browser tests, and then trimmed the frontend, backend, and build/dev paths in three bundles. Conditions: development ThinkPad, AMD Ryzen 7 7735HS, Node v26.15.0, pnpm 12.28.0, measured at commit `85b4dc9`; the changes covered here span `414ae60..85b4dc9`. The A/B numbers below are in-process interleaved measurements (AB/BA ordering, 15 rounds, medians) taken during each bundle, so they are the evidence for each change's effect. The mitata bench numbers further below are a separate full run at the end of the round; their shapes differ from the A/B harnesses (for example the session and SSE benches include request construction and stream reading), so the two sets are not directly comparable case by case.

### Adopted changes

- Frontend: page-cache keys are scoped to a per-build generation and the memory page cache is bounded by entry count and estimated bytes (32 MiB by default); `cacheKeyFor` and `requestMayUseCache` avoid repeated parsing; Cloudflare ASSETS resolution is memoized including misses, so steady-state resolution makes no `fetch` calls; static-file probing stops at the first candidate hit; security headers are unified and generated into `_headers` so Workers static assets carry them; the API client's `buildUrl`, frontmatter parsing, and client/SSR hot paths were trimmed.
- Backend: session verification supports secret rotation (up to four previous secrets) without paying a full verification per key on the common path, and cookie parsing scans the header once; dispatch snapshots and default headers were unified; validator issue accumulation stops at the cap without building discarded issues, and media essence parsing was streamlined; SSE invalid-event handling drops events without assembling discarded output.
- Build/dev: dev reloads are driven by the Vite watcher alone instead of a second watcher, build scans are deduplicated, and unchanged generated files are not rewritten. Browser tests (14 cases) run in parallel by app across 3 workers, and CI caches generated images and the Playwright browser.

### A/B results

Frontend bundle:

| Case | Before | After |
| --- | --- | --- |
| `cacheKeyFor` (vary query and headers) | 2,802 ns | 2,464 ns |
| `cacheKeyFor` (vary headers only) | 1,311 ns | 568 ns |
| `requestMayUseCache` | 798 ns | 349 ns |
| Cloudflare ASSETS resolution, steady state | 26,364 ns (3 fetches) | 358 ns (0 fetches) |
| Static probe, first candidate hit | 3,168 ns | 1,001 ns |
| API client `buildUrl` | 969 ns | 460 ns |
| `parseFrontmatter` | 337 ns | 16.5 ns |

Backend bundle:

| Case | Before | After |
| --- | --- | --- |
| Session read, 1 key | 16.7 µs | 12.4 µs |
| Session read, 5 keys, oldest-key signature | 30.2 µs | 16.6 µs |
| Session read, 50 cookies before the session cookie | 54.4 µs | 21.7 µs |
| Dispatch POST (session + CSRF + origin) | 33.0 µs | 26.8 µs |
| Dispatch with `onError` hook only | 7.18 µs | 5.32 µs |
| Validator, flat object | 654 ns | 222 ns |
| Validator, nested object + array of 10 | 9.00 µs | 2.29 µs |
| Validator, array failure at the issue cap (500 items) | 19.6 µs | 8.11 µs |
| Validator, file with declared types | 294 ns | 101 ns |
| Typed SSE, 100 invalid events | 298 µs | 32.3 µs |

Build/dev bundle: dev warm rebuilds dropped from about 303 ms to about 163 ms for an island change and from about 298 ms to about 155 ms for a route change (about 1.9x); the catalog app's warm build dropped from about 682 ms to about 632 ms. The 14 browser tests take 10.8 s with 3 workers in parallel.

### Full bench run at the end of the round

`pnpm run bench` (both packages, 16 bench files) on 2026-12-12 08:35–08:38 JST after a 20-second warm-up busy loop, no other heavy work in parallel, load average about 0.2–1.0, mitata clock estimate about 2.99–3.03 GHz for every file. Values are mitata averages.

| Bench | Case | Average |
| --- | --- | --- |
| cloudflare | dynamic page (assets negative cache steady) | 6.07 µs |
| cloudflare | static hit (ASSETS stub) | 5.48 µs |
| cloudflare | 404 miss (assets negative cache steady) | 4.46 µs |
| page-cache | `PageCache.get` hit / miss | 4.85 ns / 3.84 ns |
| page-cache | `requestMayUseCache` (no auth headers / cookie present) | 157.83 ns / 149.17 ns |
| page-cache | `cacheKeyFor` (no vary / vary query and headers / vary headers only) | 1.45 ns / 1.29 µs / 249.83 ns |
| page-cache-store | memory get hit / set overwrite / set + invalidateTags cycle | 226.32 ns / 1.97 µs / 3.32 µs |
| page-cache-store | sqlite set overwrite; D1 set overwrite (compat) | 30.03 µs; 75.70 µs |
| render | `renderPage` plain / 3 islands | 8.14 µs / 12.41 µs |
| router | `router.match` static / param / miss (45 routes) | 6.54 ns / 875.12 ns / 163.81 ns |
| router | `router.match` last static / param after statics / miss (5,002 routes) | 19.18 ns / 268.21 ns / 174.76 ns |
| runtime | static hit / endpoint hit / dynamic page / 404 miss | 5.43 µs / 7.42 µs / 7.86 µs / 5.97 µs |
| serializer | serialize / deserialize / round-trip rich payload | 28.43 µs / 28.22 µs / 56.25 µs |
| stream | streaming shell / total (10 boundaries) / plain total | 45.99 µs / 80.07 µs / 9.08 µs |
| body | POST JSON 10 KB / multipart 50 KB / GET query | 25.80 µs / 245.56 µs / 5.60 µs |
| dispatch | GET public / params / POST body validation / heavy validation (50 items) | 4.92 µs / 6.10 µs / 19.26 µs / 61.18 µs |
| hooks | no hooks / empty hooks / hooks with callbacks | 4.65 µs / 4.18 µs / 6.28 µs |
| openapi | generate (12 routes) | 29.72 µs |
| session | read fresh / same request again | 6.33 µs / 1.57 µs |
| session | read with 2 keys / 5 keys current / 5 keys oldest (current-key and oldest-key signatures) | 6.94 µs / 7.96 µs / 7.91 µs |
| session | read with 50 cookies before the session cookie | 11.37 µs |
| session | dispatch POST (session + CSRF + origin) | 36.29 µs |
| session-store | memory set overwrite; sqlite set; D1 set (compat) | 1.82 µs; 15.77 µs; 29.09 µs |
| sse | untyped 100 events / typed 100 events / typed 100 invalid events | 173.71 µs / 196.55 µs / 326.76 µs |
| validator | flat / nested + array of 10 / failure at cap (500 items) / file types | 127.97 ns / 2.06 µs / 8.24 µs / 35.76 ns |

A repeat of the session and SSE benches confirmed the shape: the first bench in a cold process measured at about 1.30 GHz and inflated its first cases (fresh session read 12.30 µs), while later cases and the SSE bench at about 3.03 GHz matched the full run (typed SSE 100 invalid events 324.73 µs against 326.76 µs). The full-run values above are therefore the ones recorded.

### Trials measured and not adopted

- An `includes` branch in island payload handling: with `<` present in the payload it regressed from 146 ns to 169 ns in the A/B harness. It stays out; the current scan is kept as a deliberate trade-off.
- Omitting the pattern `lastIndex` save/restore in the validator and unifying `formatSseEvent` internals both measured neutral in the A/B harness, so neither was adopted on performance grounds.

## Tuning round 8 record (2026-12-12 to 2026-12-13)

The eighth round followed content collections, the removal of the Bun adapter, standalone `bindForm`, sharedState, the old serializer decode formats, the KV session store, and auxiliary public APIs, plus OpenAPI auth and error reflection, page-cache tag generations, conditional session update, and framework-generated CSP nonces. It starts at commit `d43b49b`. Conditions: development ThinkPad, AMD Ryzen 7 7735HS, Node v26.15.0, pnpm 12.28.0. The baseline full bench run (16 bench files, each invoked directly with `node`, after a 20-second warm-up busy loop) ran 2026-12-12 23:37–23:39 JST at a mitata clock estimate of about 3.01–3.03 GHz with load average about 0.8–1.7. The final full run (17 bench files including the new content bench, same method) ran 2026-12-13 00:00–00:02 JST at about 3.02 GHz. Each adopted change was judged by an in-process interleaved A/B against a `d43b49b` worktree (AB/BA ordering, 15 rounds, medians), and the runtime, cloudflare, and content benches were also compared process-level in ABBA order across the two trees. The A/B ratios are the evidence for each change; the bench values are the record.

The baseline run showed the dynamic page paths far from their round 7 shape: runtime dynamic page 24.47 µs and cloudflare dynamic page 21.94 µs, against 7.86 µs and 6.07 µs in round 7, while static hits and 404 misses were in line. The cause is the framework-generated CSP nonce added after round 7: assembling the default policy from the directive table cost about 3.2 µs per response in the interleaved harness, and generating and encoding the nonce cost about 2.3–2.8 µs. Content collections had no bench coverage, so this round adds `packages/frontend/bench/content.bench.ts`: build-time collection of 200 markdown posts with author references, the generated module source for 1,000 posts, startup validation and indexing of the generated data, the per-request accessors, and the frontmatter, markdown, and YAML parsers underneath. Collection and module generation run on every build and dev rebuild, and the accessors run inside page rendering, so both sides of the feature are measured.

### Adopted changes

- The default CSP policy is assembled from constant template halves around the nonce, and a declared policy is merged without a `Map` or per-directive `Set`. The policy text is unchanged, including the dev websocket sources and the static form without a nonce source. The nonce keeps its fresh 128-bit WebCrypto generation per response and its 22-character base64url form; the encoding is arithmetic instead of a `btoa` round trip with replacements.
- Frontmatter parsing scans for the closing fence and slices the body out of the source, so the body is split and rejoined only in the frontmatter block itself. Markdown rendering skips the four sanitizing replacements when a single scan finds no unsafe construct; the replacements still run whenever the scan matches, and the scan covers every construct the replacements remove.
- The YAML parser rewrites a sequence item line in place as its mapping's first line instead of copying the whole line array for every mapping in a sequence, which made a sequence of mappings quadratic in the document size.
- Content validation walks accumulate into one issues or references array instead of building and flattening an array per node. Reference checking collects each entry's references once instead of once per referenced collection, and the list of referenced collections is deduplicated. The generated content module embeds the collected data as compact JSON instead of pretty-printed JSON. Entries sort by id in codepoint order, which is the same order on every machine; id segments are ASCII by construction. The content accessors resolve a collection with one map lookup, the unknown-collection message is built only on the error path, and deep freezing skips subtrees that are already frozen.
- A session manager returns the same session requirement object on repeated calls and the same CSRF requirement object for the same session requirement, and it creates its CSRF verifier once. Requirement objects are frozen declarations, so sharing them keeps declaration identity stable for dispatch deduplication, and a wrapper that asks the manager for a requirement per request now receives the cached object.
- OpenAPI generation shares the constant error schemas across operations, in the same way the validation and internal error schemas were already shared, and converts path parameters with one replacement pass.
- The memory page cache shares one empty tag list for untagged entries and skips the deduplication set for a single-tag invalidation. Island payload validation checks the entry fields directly instead of building a key array per entry. Exports with no remaining caller became module-private, and the build computes its feed path and page pattern lists once.

### A/B results

In-process interleaved A/B against `d43b49b`, medians:

| Case | Before | After |
| --- | --- | --- |
| `contentSecurityPolicy` default with nonce | 3,249 ns | 6 ns |
| `contentSecurityPolicy` default static | 2,983 ns | 6 ns |
| `contentSecurityPolicy` declared directives | 2,910 ns | 1,640 ns |
| `contentSecurityPolicy` declared directives, dev | 3,308 ns | 1,935 ns |
| `generateCspNonce` | 2,276 ns | 1,910 ns |
| `parseFrontmatter` typical post | 4,066 ns | 2,313 ns |
| `parseFrontmatter` large body | 64,579 ns | 1,476 ns |
| `renderMarkdown` typical post | 110,429 ns | 109,149 ns |
| `parseYaml` sequence of 200 mappings | 875,136 ns | 319,450 ns |
| `validateEntryData` post with two references | 2,620 ns | 2,219 ns |
| `collectReferences` two references | 1,603 ns | 522 ns |
| `collectContentData` 200 posts, two references each | 31.23 ms | 28.88 ms |
| `contentModuleSource` 1,050 entries | 4.79 ms, 2,610,717 B | 4.38 ms, 2,446,652 B |
| `getEntry` hit | 18.0 ns | 14.1 ns |
| `resolveReference` | 16.4 ns | 12.9 ns |
| `sessionRequirement` repeated call | 129 ns | 5 ns |
| `csrfRequirement` repeated call | 147 ns | 11 ns |
| `generateOpenApi` 12 routes with auth and bodies | 83,708 ns | 74,848 ns |
| PageCache set with empty tags | 82.7 ns | 76.6 ns |
| PageCache set + invalidateTags, 1 tag | 470.7 ns | 424.4 ns |
| `readPayload` 10 islands | 4,601.8 ns | 4,131.7 ns |

ABBA process-level bench comparison across the two trees: runtime dynamic page measured 21.65 µs and 19.64 µs on the starting code against 14.85 µs and 14.10 µs after the round, cloudflare dynamic page measured 20.42 µs and 20.68 µs against 11.89 µs and 12.20 µs, and `collectContentData` measured 31.43 ms and 32.12 ms against 30.92 ms and 30.81 ms. The untouched static hit and endpoint hit paths stayed in line across the four runs. The content bench on the starting code measured `collectContentData` at 32.23 ms, `contentModuleSource` at 4.04 ms, `parseFrontmatter` at 4.35 µs for a typical post and 64.58 µs for a large body, `parseYaml` at 894.25 µs for a sequence of 200 mappings, and `createContentAccess` at 533.37 µs for 1,050 entries. The `createContentAccess` bench case measures already-frozen generated data, so its final-run value of 157.13 µs shows the validation and indexing walk with the freeze walk skipped; a cold start with fresh data still walks the data once to freeze it.

Semantic changes made for these numbers, stated plainly:

- A session manager's requirement objects have stable identity across calls. Code that compared two requirement objects from the same manager by identity now sees them as the same declaration.
- The OpenAPI error schemas are shared objects across operations and documents, as the validation and internal error schemas already were. A caller that mutates a returned document's error schema mutates the shared object.
- Content entries sort by id in codepoint order. For ids whose locale order differs from codepoint order, `getCollection` order changes to the codepoint order.
- When several content references are broken at once, the first error reported can differ from before, because references are collected once per entry and checked per target collection. Each reported error still names the file, field, collection, and id.
- The generated content module is compact JSON on one line. The module is generated output that carries a do-not-edit header, and the collected data is unchanged.

### Full bench run at the end of the round

17 bench files invoked directly with `node`, 2026-12-13 00:00–00:02 JST after a 20-second warm-up busy loop, mitata clock estimate about 3.02 GHz. Values are mitata averages. Cases not listed were within run-to-run noise of the baseline run at the start of the round.

| Bench | Case | Average |
| --- | --- | --- |
| cloudflare | dynamic page / static hit / 404 miss | 11.97 µs / 5.38 µs / 4.48 µs |
| content | `collectContentData` 200 posts, 20 authors | 30.57 ms |
| content | `contentModuleSource` 1,000 posts, 50 authors | 3.72 ms |
| content | `createContentAccess` 1,050 entries, frozen data | 157.13 µs |
| content | `getCollection` / `getEntry` hit / `resolveReference` | 3.5 ns / 3.9 ns / 12.5 ns |
| content | `parseFrontmatter` typical / large body | 2.71 µs / 1.44 µs |
| content | `renderMarkdown` typical post | 113.25 µs |
| content | `parseYaml` small mapping / sequence of 200 mappings | 2.08 µs / 307.49 µs |
| openapi | generate (12 routes) | 31.91 µs |
| page-cache-store | memory set overwrite / set + invalidateTags cycle | 2.03 µs / 3.37 µs |
| render | `renderPage` plain / 3 islands | 8.51 µs / 12.73 µs |
| router | `router.match` static / param / miss (45 routes) | 6.2 ns / 862.8 ns / 160.7 ns |
| runtime | static hit / endpoint hit / dynamic page / backend miss to page / 404 miss | 5.04 µs / 9.02 µs / 14.65 µs / 16.80 µs / 5.92 µs |
| serializer | serialize / deserialize / round-trip rich payload | 28.03 µs / 27.75 µs / 55.48 µs |
| session | read fresh / dispatch POST session + CSRF + origin | 6.20 µs / 36.18 µs |
| sse | untyped 100 events / typed 100 events / typed 100 invalid events | 169.15 µs / 191.15 µs / 322.89 µs |
| stream | streaming shell / total (10 boundaries) / plain total | 47.37 µs / 81.30 µs / 8.74 µs |
| validator | flat / nested + array of 10 / failure at cap (500 items) | 122.2 ns / 2.10 µs / 7.99 µs |

The runtime endpoint hit average of 9.02 µs carries outliers from parallel machine load during the run; its p75 was 6.81 µs, in line with the baseline run's 6.71 µs average on that untouched path. The dynamic page paths remain above their round 7 values because each document response now generates a fresh CSP nonce through WebCrypto and stamps it on the framework scripts; that generation is the remaining framework addition on the path, at about 1.9 µs in the A/B harness.

### Trials measured and not adopted

- Pooling CSP nonces from one larger `getRandomValues` call: a 64-nonce pool measured about 1.33 µs per nonce against about 2.3 µs for a fresh call with encoding, and `crypto.randomUUID` measured about 0.38 µs. The pool gives up generating the nonce fresh for each response, and a UUID carries 122 random bits against the 128-bit nonce the framework declares, so both stay out. The fresh 128-bit generation is the contract, and its platform cost is recorded as a remaining bottleneck.
- The markdown sanitizing scan is close to flat on a typical post (110.43 µs to 109.15 µs in the A/B harness) and slightly slower when the document actually contains unsafe markup (116.00 µs to 118.14 µs), because the scan runs before the replacements it cannot skip. It stays because clean documents are the common case and the scan is one pass against four replacement passes.
- Deduplicating the referenced-collection list costs a set allocation per collection declaration (1,013 ns to 1,135 ns in the harness). It stays because it removes a repeated reference scan and target set construction for every additional field that references the same collection, which the `collectContentData` A/B shows as a net gain.
- Sharing the SQLite driver, schema-version, and expiry-tracker code between the backend and frontend packages through a new backend subpath export was examined and left for a later round. The frontend's page-cache stores sit in its main entry, and importing them from the backend internal entry would pull the dispatch chunk into frontend-only bundles; a dedicated subpath keeps the bundles clean and adds a public surface decision that belongs with its own measurement of bundle sizes.


## Tuning round 9 record (2026-12-13)

The ninth round starts at commit `a8cdeeb` (the end of round 8) and trims the frontend paths that round 8 left behind: declared CSP policy assembly, page-router candidate scanning, memory page-cache overwrite, content startup validation, and the build-time content walks. Conditions: development ThinkPad, AMD Ryzen 7 7735HS, Node v26.15.0, pnpm 12.28.0. Each adopted change was judged by an in-process interleaved A/B against an `a8cdeeb` worktree (AB/BA ordering, 15 rounds, medians, output equality asserted in the harness). The machine's clock varied substantially between harness runs, so absolute A/B values move between runs and the ratios within a run are the evidence. The final full bench run (17 bench files invoked directly with `node`, 2026-12-13 00:50–00:53 JST after a 20-second warm-up busy loop) measured at a mitata clock estimate of about 3.02–3.03 GHz for every file, with other work on the machine (load average about 5.6 falling to about 1.5); untouched paths stayed in line with the round 8 final run, which is the comparison used below.

### Adopted changes

- A declared CSP policy is assembled by walking the default directive table and the declared extras and building the policy text directly, instead of merging directive tables into arrays and resolving each directive's sources into another array. Source deduplication, the `'nonce'` placeholder, the automatic script-src nonce, the dev websocket sources, and directive removal by an empty source list keep their previous meaning, and no identity cache is used, so mutating a config object between responses still changes the next policy.
- The page router indexes each first-segment bucket by the second segment as well: routes whose second segment is static are tried only when the path's second segment matches, and the remaining routes keep their sorted priority after them, which is the order the specificity sort already gave them. A param route behind many static siblings no longer scans every sibling.
- The memory page cache overwriting an entry with the same tags updates the entry in place in the entry map and skips the tag-index removal and reinsertion; the entry still moves to the newest eviction position, and overwrites that change tags or exceed the byte bound take the previous path.
- `cacheKeyFor` builds vary keys as length-prefixed values instead of a JSON array, so no query/header arrays or JSON text are allocated. Page-cache keys are scoped to a per-build generation, so the key text change does not reach entries written by another build.
- Content startup validation walks collections and entries without `Object.entries` pairs or a `map` pass, checks entry keys directly instead of through a set, and deep-freezes by key instead of by an allocated values array. The validation itself is unchanged: generated data is still fully checked and frozen at startup.
- The build-time content walks (unknown-field, serializable-output, and reference collection) carry one mutable path array with push/pop and copy it only when an issue or reference is recorded. Reference checking builds each target collection's id set once across referencing collections, entries sort in place, and the generated content module source is concatenated directly instead of joined from an array; the generated text is byte-identical.
- The seven identical `isRecord` definitions in the frontend package became one leaf module (`src/record.ts`) with no imports, so no entry gains a new dependency edge; the image-generation check that also accepts arrays was renamed `isObjectLike` to state the difference. The frontend main entry's transitive dist size moved from 60,426 B to 61,554 B with the round's router, CSP, and page-cache code and the new record chunk; the content entry moved from 4,220 B to 4,317 B and the sqlite entry from 14,835 B to 15,481 B.

### A/B results

In-process interleaved A/B against `a8cdeeb`, medians. The CSP, router, page-cache, and content-access rows are from one harness run and the cache-key, module-source, and validation rows from adjacent runs at a different clock, so compare each row's ratio rather than absolutes across rows:

| Case | Before | After |
| --- | --- | --- |
| `contentSecurityPolicy` declared directives with nonce | 4,061 ns | 1,886 ns |
| `contentSecurityPolicy` declared directives, dev | 4,449 ns | 1,999 ns |
| `contentSecurityPolicy` declared directives, static | 3,928 ns | 1,567 ns |
| `router.match` param (45 routes) | 1,514 ns | 543 ns |
| `router.match` miss (45 routes) | 499 ns | 493 ns |
| `router.match` param behind 1,000 static siblings | 18,789 ns | 398 ns |
| `router.match` nested param behind 1,000 static siblings | 18,791 ns | 423 ns |
| Memory page-cache set overwrite, 1 tag (1,000 entries) | 3,198 ns | 1,816 ns |
| Memory page-cache set + invalidateTags cycle | 3,473 ns | 3,489 ns |
| `cacheKeyFor` vary query and headers | 1,123 ns | 953 ns |
| `cacheKeyFor` vary headers only | 331 ns | 215 ns |
| `createContentAccess` 1,050 entries, frozen data | 148,419 ns | 127,755 ns |
| `createContentAccess` 110 entries, fresh data | 53,583 ns | 50,756 ns |
| `validateEntryData` post with a reference | 1,447 ns | 1,195 ns |
| `collectReferences` post with a reference | 493 ns | 483 ns |
| `contentModuleSource` 1,050 entries | 2.96 ms | 2.68 ms |

Semantic changes made for these numbers, stated plainly:

- Page-cache vary keys have a new text form (length-prefixed values instead of a JSON array). Keys are scoped to a per-build generation, so entries written by a previous build are not read under the new form.
- A declared CSP directive whose sources are `undefined` (reachable only by calling the internal assembly directly, since config validation rejects non-array sources) is treated as absent instead of throwing. Directives inherited through a prototype are ignored, as they were when the merge read own entries only.

### Full bench run at the end of the round

17 bench files invoked directly with `node`, conditions as above. Values are mitata averages. Cases not listed were within run-to-run noise of the round 8 final run.

| Bench | Case | Average |
| --- | --- | --- |
| cloudflare | dynamic page / static hit / 404 miss | 11.97 µs / 5.78 µs / 4.40 µs |
| content | `collectContentData` 200 posts, 20 authors | 30.05 ms |
| content | `contentModuleSource` 1,000 posts, 50 authors | 2.85 ms |
| content | `createContentAccess` 1,050 entries, frozen data | 139.82 µs |
| content | `parseFrontmatter` typical / large body | 2.56 µs / 1.41 µs |
| content | `renderMarkdown` typical post | 112.76 µs |
| page-cache | `cacheKeyFor` vary query and headers / vary headers only | 1.15 µs / 147.07 ns |
| page-cache-store | memory set overwrite / set + invalidateTags cycle | 1.74 µs / 3.43 µs |
| render | `renderPage` plain / 3 islands | 8.20 µs / 12.46 µs |
| router | `router.match` static / param / miss / rest (45 routes) | 6.21 ns / 272.80 ns / 150.72 ns / 409.96 ns |
| router | `router.match` last static / miss (5,002 routes) | 19.08 ns / 183.43 ns |
| runtime | static hit / endpoint hit / dynamic page / 404 miss | 5.26 µs / 5.77 µs / 12.52 µs / 5.34 µs |
| serializer | serialize / deserialize / round-trip rich payload | 27.41 µs / 27.94 µs / 54.77 µs |
| session | read fresh / dispatch POST session + CSRF + origin | 6.08 µs / 36.60 µs |
| sse | untyped 100 events / typed 100 events / typed 100 invalid events | 169.54 µs / 199.87 µs / 321.80 µs |
| stream | streaming shell / total (10 boundaries) / plain total | 47.18 µs / 80.64 µs / 9.00 µs |
| validator | flat / nested + array of 10 / failure at cap (500 items) | 127.39 ns / 2.04 µs / 8.14 µs |

### Trials measured and not adopted

- Caching the declared CSP policy as template halves keyed by config identity measured about 21.5 ns per response against about 728 ns for the direct assembly in the same trial run. It stays out: the validated config object is not frozen, so an identity cache would silently keep serving the old policy after a caller mutates the directives, and freezing the config to make the cache sound is a declaration-semantics decision of its own. The direct assembly keeps mutation meaning intact.
- Serializing by building the encoded text directly measured slower than building the encoded tree and letting `JSON.stringify` walk it (about 29.8 µs against 26.5 µs for the rich payload in the trial run), and collecting text parts in an array for one join measured about 52.9 µs. Rewriting the tree construction with manual loops instead of `map`/`Object.entries` measured flat across runs (about −5% in one trial, +1% and −1% in the A/B harness) and pushed the encoder over the complexity limit, so the serializer is unchanged this round.
- Sharing the cross-package store helpers (SQLite driver, schema-version, expiry tracker, D1 migration) was measured and left for a later round again, now with bundle numbers: the frontend main entry's transitive dist is 61,554 B and the backend `./internal` entry's is 52,002 B including the dispatch chunk, so importing the helpers through `./internal` would pull most of that into frontend-only bundles. A dedicated subpath avoids that, but the helpers split into a runtime-agnostic part (expiry tracker, schema-version, D1 migration, used by the frontend main entry on Cloudflare) and a Node-only part (the SQLite driver and schema, used only by the sqlite entries), so sharing needs two new subpath exports or a split that keeps `node:sqlite` out of the main entry. That public-surface decision belongs with its own review; the duplicated code is about 175 lines per package.
- Markdown rendering inside content collection (about 23 ms of the 30.05 ms collection) stays as it is for the reasons recorded in round 8: worker parallelism has no stable worker entry in the bundled dist layout, and a rendered-output cache keyed by body content needs an invalidation story for renderer changes.

## Tuning round 10 record (2026-12-13)

The tenth round starts at commit `4af2176` and trims build-time and bundle costs: duplicate Preact copies in the client bundle, unused framework modules in the generated server entry, the framework surface the CLI loads at startup, the copy of the static output into the Cloudflare assets directory, and the Vite wrapper layer in the build and dev paths. Conditions: development ThinkPad, AMD Ryzen 7 7735HS, Node v26.15.0, pnpm 12.28.0. The before and after numbers below come from the same two measurement apps in the same session, before the round and after it: a static app with 101 pages and a runtime app with one counter island, an SSR page, and a JSON echo endpoint. Build times are medians of seven (static) and five (runtime) direct `kamski build` runs; throughput is autocannon with 20 connections, a 5-second warm-up, and an 8-second measurement, two rounds each. The machine's clock varies, so build and throughput absolutes move between sessions and the within-session ratios are the evidence.

### Adopted changes

- The client and server bundles and the dev server resolve `preact`, `preact/hooks`, `@preact/signals`, and `@preact/signals-core` with `resolve.dedupe`, so the framework's copy and the app's copy of Preact are one module in the output. The counter island's loaded client JS goes from 28,760 B raw / 10,195 B gzip to 18,678 B raw / 7,906 B gzip.
- The generated server bundle tree-shakes framework modules with `moduleSideEffects: false`, the same treatment the client bundle already had, scoped to the framework packages' own roots derived from the build alias. App modules and dependency packages keep their side effects. A top-level audit of the framework packages found only pure initializers (constant tables, contexts, brands, and the queued-cookie registry, which is retained whenever its functions are used), so no module needed an exclusion. The static app's generated server entry goes from 131,021 B to 57,239 B and the runtime app's from 202,183 B to 128,519 B, and the markdown renderer is in neither bundle when no route uses it.
- The frontend internal surface is split into narrow entries (`internal/build`, `internal/content`, `internal/dev`, `internal/i18n`, `internal/markdown`) beside the full `internal` entry, which re-exports them and keeps its previous names. The CLI imports the narrow entries, the generated content module imports `internal/content`, and markdown rendering loads on the first content entry that needs it, so a build without content collections does not load the markdown renderer. Importing the CLI build entry in a fresh process goes from about 145 ms to about 111 ms in this session, and the full internal entry still imports in about 138 ms for the paths that use it.
- The Cloudflare assets directory is populated with hardlinks to the static output where the filesystem allows it, with a copy as the fallback per file, and symlinks in the output are dereferenced as before. Both trees are generated output of the same build, and each build regenerates the assets tree after writing the static output.
- The CLI loads Vite through its `vite` dependency directly in the build path and the dev server, instead of through the `vite-plus` wrapper. Interleaved fresh-process imports measure about 266 ms for `vite` against about 285 ms for `vite-plus` in this session. The toolchain commands (`vp pack`, `vp check`, `vp test`) still run through Vite+.
- The CSP nonce generator reuses one 16-byte buffer and encodes it in three-byte groups. Each nonce is still 128 fresh bits from `crypto.getRandomValues` in the same 22-character base64url form; the in-process median goes from 4.51 µs to 3.65 µs in this session.

### Before and after

| Case | Before | After |
| --- | --- | --- |
| Static build, 101 pages (median of 7) | 735 ms | 608 ms |
| Runtime build (median of 5) | 727 ms | 608 ms |
| Generated server entry, static app | 131,021 B | 57,239 B |
| Generated server entry, runtime app | 202,183 B | 128,519 B |
| Loaded client JS, counter island | 28,760 B raw / 10,195 B gzip | 18,678 B raw / 7,906 B gzip |
| Cold start to first 200 (2 rounds) | 252 / 246 ms | 148 / 224 ms |
| SSR throughput (2 rounds) | 7,941 / 7,162 rps | 7,999 / 7,651 rps |
| JSON echo throughput (2 rounds) | 9,739 / 9,848 rps | 9,756 / 9,692 rps |
| `generateCspNonce` (in-process median) | 4.51 µs | 3.65 µs |

Throughput is in line with the before numbers at the same warm-up; the round's gains are in build time, bundle size, and cold start.

Semantic changes made for these numbers, stated plainly:

- The frontend package gains five internal subpath entries. The full `internal` entry keeps every previous name, and the generated content module now imports `createContentAccess` from `internal/content`.
- The Cloudflare assets files are hardlinks to the static output files on the same filesystem. Editing a generated file in place in one tree changes the other tree until the next build regenerates both; a copy is used whenever linking fails, including across filesystems.

### Trials measured and not adopted

- Narrowing the client entry's re-export of the public surface to type-only names plus `defineIsland` produced a byte-identical client bundle, because the client bundle already tree-shakes framework modules, and build times were unchanged. The client and server entries keep exporting the same names, which the declaration tests pin.
- Pooling CSP nonce bytes from one larger `getRandomValues` call measured about 0.83 µs per nonce and `crypto.randomUUID` about 0.48 µs, against 3.65 µs for the adopted form. They stay out for the reasons recorded in round 8: the pool holds future nonces in memory and repeats its sequence across a fork, and a UUID carries 122 random bits against the declared 128-bit nonce.
- The SQLite session and page-cache stores already share the driver, schema migration, and expiry tracker through the core package, and the remaining store code is the session and page-cache domain logic itself, so there is no parallel implementation left to merge there.

## Current performance characteristics

The values in this section are current as of tuning round 10 (2026-12-13, starting at commit `4af2176`), after content collections, the feature removals and auxiliary API trim, OpenAPI auth and error reflection, page-cache tag generations, framework-generated CSP nonces, second-segment router indexing, direct declared-CSP assembly, Preact deduplication in the client and server bundles, framework tree-shaking in the generated server entry, and the narrow internal entries the CLI loads. Where a value comes from an A/B harness rather than the mitata bench, that is stated.

### Matching and dispatch

- The dispatch table narrows candidates by an index on the first segment, and the candidate list preserves the original table's order (the contract "the table's order is the priority" stands). Path splitting and decoding happen in a single pass. Broken % encodings are passed through by a pre-check, so no exception cost is paid.
- Query keys that are collected as arrays are determined by the schema's shape, so introspection happens only once, through memoization per schema identity.
- Both the backend dispatch table and the page router index candidates by first segment, preserving the sorted table order as priority. At 45 routes `router.match` is 6.2 ns for an exact static hit, 272.8 ns for a param hit, and 150.7 ns for a miss; each first-segment bucket is also indexed by the second segment, so a param route behind 1,000 static siblings matches in about 0.4 µs in the round 9 A/B harness instead of scanning the siblings (about 18.8 µs). At 5,002 routes the last static route is 19.1 ns and a miss is 183.4 ns (before tuning: 185.63 and 45.09 µs for the last route and a miss). Building the router parses each pattern once: `createRouter` takes about 34 µs at 45 routes and 5.0 ms at 5,002 routes.
- Most of POST's cost is on the platform side (undici's Request construction, body reading, Response construction); the framework-side gate and matching are in the 1–3 µs range. Heavy validation (nested body, array of 50 items, params, coerced query) brings dispatch to 60.04 µs, of which the validator's share is visible in the validator bench (nested + array of 10 alone is 2.10 µs).

### Validation and serialization

- The validator precomputes the results of scanning declarations at schema construction time and reuses them. A flat object is 122.2 ns, nesting plus an array of 10 is 2.10 µs, and Standard Schema's `validate` is 129.2 ns. Failures stop accumulating at the issue cap: an array failure with 500 items is 7.99 µs and an object failure with 120 fields is 12.03 µs.
- The serializer's round-trip for a rich payload (Date, RegExp, Set, Map, BigInt, 50 items sharing a reference) is 56 µs after the inline-primitive encoding (91.76 µs at baseline), against about 7 µs for JSON.stringify + JSON.parse of the plain subset. `JSON.parse` of the encoded form is still most of deserialize (about 22 of 28 µs in the round 2 harness). Across rendering as a whole, preact-render-to-string dominates, and the framework's addition is limited to island collection and props serialization.
- Typed SSE adds about 0.22 µs per event over untyped `sseResponse` with the same payload (191.15 vs 169.15 µs per 100 events): schema validation plus JSON serialization, formatted directly into the wire chunk. Invalid events cost more in the bench shape, 322.89 µs per 100 events including stream reading, because issues and the validation error are assembled for each dropped event; the round 7 A/B harness, which measures the drop path without the bench's stream shape, went from 298 µs to 32.3 µs per 100 invalid events. The untyped async-iterable path itself costs 1.74 µs per event, against 0.44 µs per event for `createSseStream`'s direct enqueue; the remaining gap is the pull-per-event stream machinery, and batching probes, a producer pump, and prefetch all measured flat or slower than it saves.

### Sessions, hooks, and stores

- A signature is a deterministic function of (key, payload), so results are memoized per manager (cap 1,024 entries). Signature verification results are also memoized per Request (the storage side is read every time). `readSession` on a fresh request is 6.20 µs at about 3 GHz; the same request again is 1.55 µs. Secret rotation verifies against the current secret plus up to four previous secrets: reading with 2 keys is 7.12 µs, with 5 keys 7.74 µs for a current-key signature and 8.01 µs for an oldest-key signature, and 10.91 µs with 50 cookies before the session cookie in the header. A session manager returns the same requirement objects on repeated calls, so asking for a requirement per request costs about 5 ns for the session requirement and about 11 ns for the CSRF requirement in the round 8 A/B harness.
- The remaining floor is platform cost: WebCrypto signing itself, and its first-time initialization, stay on the platform side as long as the Web-standard crypto API is used (not re-measured in this baseline).
- Observation hooks make no snapshot when no callback is registered, so their addition is nearly zero (4.65 µs without hooks vs 4.18 µs with an empty hooks object is within run-to-run and group-order noise; callbacks bring it to 6.28 µs). An `onError`-only hooks object dropped from 7.18 µs to 5.32 µs in the round 7 A/B harness.
- The memory session store's `set` sweeps expired entries only when the earliest known expiry has passed: at 1,000 entries set is 0.22 µs (7.39 µs when it scanned every entry). The memory page-cache store indexes entries by tag, so `invalidateTags` is proportional to the tagged entries, and the cache is bounded by entry count and estimated bytes (32 MiB by default, counting title, body, island fields, and meta): at 1,000 entries with a roughly 2 KB page, set overwrite is 1.74 µs and the set + invalidateTags cycle is 3.43 µs (17.80 µs before tag indexing); overwriting with the same tags skips the tag-index maintenance. The cycle number includes same-key delete/set churn in the bench shape.
- The SQLite page-cache store's `set` is 30.22 µs at 1,000 entries (907.43 µs before tuning), and the D1 page-cache store's is 85.04 µs (364.92 µs before, compat layer). Both track the earliest known expiry and run the expiry-index-assisted sweep (tag rows of expired entries, then the expired entries) only when it is due, followed by the upsert and tag replacement, in one transaction or batch. Orphan tag rows are swept once at open or first use instead of on every set. Session stores have the same expiry index and sweep skipping: SQLite set is 15.65 µs and D1 set 28.96 µs at 1,000 entries.
- OpenAPI generation is 31.91 µs for a 12-route table, negligible as build-time processing. The error schemas in the document are shared constant objects.

### Static serving, caches, and streaming

- Static file resolution results (including misses) are memoized per pathname (because dist does not change while running), and on Cloudflare the ASSETS resolution is memoized including negative results, so steady-state resolution makes no `fetch` calls: a dynamic page is 11.97 µs, a static hit 5.38 µs, and a 404 miss 4.48 µs in the bench. The dynamic page carries a fresh CSP nonce per response, generated through WebCrypto at about 1.9 µs in the round 8 A/B harness, and the default policy text is assembled from constant template halves around the nonce. Security headers are generated into `_headers`, so Workers static assets carry them without a worker invocation. Page-cache keys are scoped to a per-build generation, so a new build does not read the previous build's entries; `cacheKeyFor` is 4.6 ns with no vary, 147.1 ns with vary headers only, and 1.15 µs with vary query and headers (length-prefixed vary values instead of a JSON array), and `requestMayUseCache` is about 150 ns. A declared CSP policy is assembled directly from the directive tables at about half the previous cost in the round 9 A/B harness, with no identity cache, so config mutation between responses keeps its meaning. A `PageCache.get` hit is 4.0 ns.
- Streaming SSR of a page with 10 already-resolved `AsyncBoundary` tasks: shell (first chunk) 47.37 µs, total 81.30 µs, against 82.67 µs for `renderPageResolved` and 8.74 µs for streaming a plain page. Through `streamDocumentResponse` the total is 108.04 µs; the first read carries head and shell together. Settled boundaries drain from a completion-order queue by index instead of repeated `Promise.race` probing.

### Content collections

- Collecting 200 markdown posts with author references takes 30.05 ms in the bench, and rendering each post's markdown through `marked` is most of it: `renderMarkdown` for a typical post is 112.76 µs, so 200 posts account for about 23 ms of the collection. Frontmatter parsing is 2.71 µs for a typical post and 1.44 µs when the body is large, because the body is sliced out of the source instead of split and rejoined. A YAML sequence of 200 mappings parses in 307.49 µs, and a small mapping in 2.08 µs.
- The generated content module embeds the collected data as compact JSON: for 1,000 posts and 50 authors the module source is 2,446,652 B and takes 2.85 ms to generate in the bench. Startup validation and indexing of 1,050 entries measures 139.82 µs on already-frozen data, and a cold start also walks the data once to freeze it; the generated data is still fully validated and frozen at startup. The per-request accessors are map lookups: `getCollection` is 3.5 ns, a `getEntry` hit is 3.9 ns, and `resolveReference` is 12.5 ns.

### Builds and output

- Image variants are cached in `node_modules/.cache/kamski/images/`. Apps with images pay the conversion on a cold build (catalog 8.89 s cold vs 0.44 s warm; articles 4.55 vs 0.55 s; shop 4.25 vs 0.48 s; upload 2.60 vs 0.45 s) and the cache removes nearly all of it. Apps without images build in 0.38–0.79 s either way. The cache is not used for user-provided transformers or for apps without node_modules.
- Dev warm rebuilds are driven by the Vite watcher alone: about 163 ms for an island change and about 155 ms for a route change in round 7 (about 303 ms and 298 ms before), and unchanged generated files are not rewritten. The catalog app's warm build is about 632 ms. The 14 Playwright browser tests take 10.8 s with 3 workers in parallel, and CI caches generated images and the Playwright browser between runs.
- Measuring through `pnpm run build` adds about 1.9–2.4 s per invocation on this machine (admin: 2.69–3.19 s via pnpm vs 0.77–0.80 s direct, interleaved), because pnpm's dependency verification runs the minimumReleaseAge policy check. Build numbers above therefore use the direct binary; the pnpm overhead is not framework build time.
- `kamski start` serves the last `kamski build` output (`.kamski/build-manifest.json` plus the generated server entry) and does not rebuild or import the build toolchain; without usable build output it fails immediately and names the remedy. Shop cold start to first response measured a 197 ms median at 72.6 MB idle RSS in round 6, against 741 ms and 271.7 MB for building in the serving process.
- Client output is minified with rolldown's `output.minify` (because in a lib-format build `build.minify` does not take effect). Server-side output is not minified: readability of stack traces is preferred over byte count. Composition of the largest chunk (articles, no islands, measured by rendered module length): preact about 15.4 KB, signals-core about 7.0 KB, framework client about 5.7 KB, `@preact/signals` integration about 4.8 KB, serializer/island about 4.6 KB, preact hooks about 2.7 KB. The signals parts were pulled in only by the serializer's signal support, so they are now a lazy chunk of about 7.9 KB raw / 3.0 KB gzip, loaded only for signal props or by islands that import signals themselves; preact itself is now the dominant initial cost.

## Tuning candidates (remaining after round 10)

1. **Cold-build image conversion.** Still the largest cold-build cost in image-using apps, substituted by the image cache on warm builds. Worker-thread parallelism measured real (catalog's 14 PNGs: 8.35 s sequential, about 4.9 s with 4 workers in a prototype), but the bundled `dist` layout has no stable sibling worker entry for the image code (the explicit `./internal` export added since round 2 carries no image-conversion entry), so adopting it needs an eval-string codec copy or a new internal export, plus its own failure and coverage surface. CI now caches generated images (and the Playwright browser), so the remaining exposure is a cold local build or a cache-miss CI run. Revisit if a stable worker entry appears for another reason, or if cold builds become a measured pain (many-image apps, frequent cache misses).
2. **Serializer `JSON.parse` share.** Deserialize is 28 µs for the rich payload and most of it is parsing the encoded form. The remaining format levers were measured in round 2 and rejected: object entries as a record and eliding unshared ids both lost on the decode/encode side, and shorter tags trade wire-form readability for a few percent of parse time.
3. **SSE pull-per-event machinery.** Untyped `sseResponse` is 1.74 µs per event against 0.44 µs for direct enqueue. Batching probes, a larger `highWaterMark`, a producer pump, and prefetch all measured flat or slower; what remains is the platform stream's per-chunk cost.
4. **Memory page-cache `set` index maintenance.** Set overwrite is 1.74 µs at 1,000 entries with a roughly 2 KB page after the same-tags fast path; the remaining cost is the tags snapshot, byte estimation for the memory bound, and entry allocation. If a workload sets far more than it invalidates, a lazier index could be measured, but the current trade is deliberate.
5. **D1 page-cache `set`.** 85.04 µs at 1,000 entries in the compat layer, against 30.22 µs for SQLite. The remaining gap is per-statement compat overhead (the compat layer prepares each statement plus change counters); real D1 network cost dominates both in production, and the batch is already a single round trip.
6. **Heap growth retained as RSS under load.** After 3,000 mixed requests shop's RSS stays at 143–149 MB against about 72 MB idle, while `heapUsed` after a forced GC is 13.4 MB; the difference is V8's reserved heap. Allocation cuts (round 4) shrink the growth rate, and `--max-semi-space-size` is a deployment lever; whether the framework should do anything else depends on a workload where retained RSS, not throughput, is the constraint.
7. **Client API and form code in the server entry.** Islands pull about 11.4 KB of client-feature code into shop's server bundle. Stubbing it on the server was measured and not taken in round 6 on semantic risk; revisit only with a server-safe contract for those helpers.
8. **Markdown rendering inside content collection.** Rendering through `marked` is about 23 ms of the 30.05 ms collection of 200 posts in the bench, and it runs on every build and dev rebuild for every content entry. The collection already reads files in parallel, and the rendering itself is synchronous CPU work in the build process. Worker-thread parallelism has the same stable-entry question as image conversion, and a rendered-output cache keyed by body content would need an invalidation story for renderer changes.
9. **Cross-package store helpers.** The SQLite driver, schema-version helpers, expiry tracker, and D1 migration exist in both packages in near-identical form (about 175 lines per package). Round 9 measured the bundles: the frontend main entry's transitive dist is 61,554 B, the frontend sqlite entry's is 15,481 B, and the backend `./internal` entry's is 52,002 B including the dispatch chunk, so sharing through `./internal` would pull most of that into frontend-only bundles. A dedicated subpath avoids that, but the runtime-agnostic helpers (expiry tracker, schema-version, D1 migration) and the Node-only SQLite driver would need separate subpaths to keep `node:sqlite` out of the frontend main entry; that public-surface decision is still open.

## Remaining bottlenecks

- Cold-build image conversion and the per-invocation pnpm policy check (about 2 s through `pnpm run build`, outside the framework) dominate wall-clock build time in the shapes measured above.
- Server cold start is now dominated by platform costs: Node startup (about 38 ms), the first `node:http` import (40–60 ms depending on clock), and parsing and executing the generated server entry (35–37 ms for shop at a warm clock). The framework-side remainder is the manifest read and runtime construction, inside the 24–26 ms `startServer` total.
- The cost of WebCrypto signing itself, and its first-time initialization, remain on the platform side as long as the Web-standard crypto API is used.
- Each document response generates a fresh 128-bit CSP nonce through WebCrypto `getRandomValues`, at about 1.9 µs per response including encoding in the round 8 A/B harness. Pooling nonces and UUID nonces were measured and stay out, so this platform cost stands on every dynamic page response.

## Optimizations not taken

- Minifying server output: measured in round 6 at about 1.5 ms of parse time and 35% smaller bytes for shop's entry, with process-level import inside clock noise; stack-trace readability is preferred at that price.
- Applying `moduleSideEffects: false` across the board: it risks dropping side effects of dependency packages, so it is limited to the framework's own modules.
- Removing the integrated handler's double URL parse: measured at about 0.1–0.2 µs, which does not justify changing the generated entry's contract.
- SSE and streaming-document pull batching, and larger stream `highWaterMark`: measured flat or slower in interleaved A/B (see the tuning record).
- Progressive image resizing: isolated resize improved, interleaved cold builds did not, and output quality would have changed.
- Serializer object entries as a JSON record, eliding ids for unshared containers, and shorter tag names: measured in round 2; the first two lose on decode/encode, the third trades wire-form readability for a few percent of parse time.
- SSE producer pump and one-event prefetch: measured flat against the current pull after per-variant warm-up.
- Cold-build image conversion in worker threads: parallelism measured real in a prototype, but there is no stable worker entry in the bundled dist layout, and the image cache already removes the cost on warm builds.
- Enabling Node's compile cache from the framework: measured inside clock noise in round 6, and it writes a cache directory as a side effect of starting; it stays a deployment option.
- Reusing build output at start behind a freshness fingerprint: invalidation would have to cover arbitrary imports, config environment reads, and dependency contents, and a miss would silently serve a stale app. Start serves the last build under an explicit contract instead (round 6).
- Pooling CSP nonces from one larger `getRandomValues` call, and UUID nonces: measured in round 8 at about 1.33 µs and about 0.38 µs per nonce against about 1.9 µs for fresh generation with encoding. The pool gives up per-response freshness, and a UUID carries 122 random bits against the declared 128-bit nonce.
- Caching the declared CSP policy by config identity: measured in round 9 at about 21.5 ns per response against about 728 ns for direct assembly, but the validated config is not frozen, so the cache would serve a stale policy after mutation; freezing the config to make it sound is a separate declaration-semantics decision.
- Building the serializer's encoded text directly instead of an encoded tree for `JSON.stringify`: measured in round 9 at about 29.8 µs against 26.5 µs for the rich payload, and a parts-array join at about 52.9 µs; the tree plus native stringify stands.
