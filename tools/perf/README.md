# Performance measurement scripts

These scripts produce the numbers recorded in `docs/performance.md`. Each script prints the
measurement commit, date, Node version, and CPU before its results, so a recorded value carries
its source and conditions. The scripts run on the development machine against a built tree:
`pnpm install`, `pnpm run build`, and a `kamski build` in each dogfooding app a script serves.

- `pnpm perf:mitata` runs a 20-second warm-up load and then each package bench file directly
  with `node bench/<name>.bench.ts`, in package order. Arguments filter bench files by
  substring, for example `pnpm perf:mitata frontend/router`. The bench tasks behind
  `pnpm bench` run through `vp run`, which caches task results and can replay earlier output;
  recorded runs use this script.
- `pnpm perf:browser` measures the halls app in headless Chromium through Playwright: the
  initial load of `/app/halls` in fresh contexts, SPA transitions between the hall list and a
  hall detail, and the DOM work in the shipped `navigation-dom` module (document sanitizing,
  alternate-link rewriting, and `history.replaceState`), which the script serves transpiled
  from source into a Chromium page. `pnpm perf:browser -- --hmr` adds the dev-server HMR
  measurement, which edits the halls login heading, times the updated DOM, and restores the
  file byte for byte. A dev-server run replaces the app's build state, so a `kamski build` in
  `dogfooding/halls` comes before the start-based measurements again after an HMR run; the
  scripts check for the build manifest and say so when it is missing.
- `pnpm perf:http` measures the halls app served by `kamski start` with autocannon: cold start
  to the first response, then `GET /status` (a server page, a page-cache hit after warm-up)
  and `GET /api/halls` (a JSON endpoint) at 20 connections, with a 2-second warm-up run
  discarded before each 8-second measured run, in ABBA order, and the server RSS after the
  rounds.
- `pnpm perf:build` times the direct `kamski build` binary for the halls, shop, and articles
  apps: one warm-up round discarded, then measured rounds that rotate the app order. The
  image cache under each app's `node_modules/.cache` stays in its current state, and the
  script states that condition in its output.
- `pnpm perf:bundle` reports client bundle sizes from the built apps, halls by default: the
  loader's static import graph and the lazy chunks outside it, raw and gzip. Arguments name
  other dogfooding apps.

Absolute values move with the CPU clock state and parallel work. The effect of a change is
judged by the ratio of an A/B taken close together under the same conditions: interleaved
blocks in one process for small functions, and ABBA ordering across processes or builds,
because a fixed old-then-new order manufactures apparent differences through execution-order
bias and clock drift. A measurement session records the current values in
`docs/performance.md` together with the commit it measured.
