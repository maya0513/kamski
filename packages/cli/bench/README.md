# Benchmarks

Run with `vp run bench` (or `node bench/<name>.bench.ts`). The runner is [mitata](https://github.com/evanwashere/mitata).

- **content** — content collections: build-time collection of 200 markdown posts with author references (`collectContentData`, including frontmatter parsing, schema validation, reference checking, and markdown rendering), the generated module source for 1,000 posts, startup validation and indexing of the generated data (`createContentAccess`, measured on already-frozen data, so the freeze walk is a no-op), the per-request accessors (`getCollection` including the cached localized selection over 1,000 entries, `getEntry`, `resolveReference`), and the parsers underneath (frontmatter, markdown rendering including 200 distinct short posts cached and uncached, YAML including a sequence of 200 mappings)
- **boundary** — the client boundary check that runs on every import the client bundle resolves: a relative import from a page, bare package and framework client imports, and the environment-reference scan of a 200-line module. The check prepares its path tables once per boundary options object, and the bench reuses one options object for the whole run
