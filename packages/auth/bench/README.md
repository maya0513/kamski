# Benchmarks

Run with `vp run bench` (or `node bench/<name>.bench.ts`). The runner is [mitata](https://github.com/evanwashere/mitata).

- **session** — looks at the addition of signed-cookie verification and of a dispatch composing the session/CSRF requirements. To match real requests, the bench builds a new Request each time (so as not to break the premise that the signature verification memoization is effective only for repetitions within the same request)
