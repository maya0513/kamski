# Benchmarks

Run with `vp run bench` (or `node bench/<name>.bench.ts`). The runner is [mitata](https://github.com/evanwashere/mitata).

- **content** — content collections: build-time collection of 200 markdown posts with author references (`collectContentData`, including frontmatter parsing, schema validation, reference checking, and markdown rendering), the generated module source for 1,000 posts, startup validation and indexing of the generated data (`createContentAccess`, measured on already-frozen data, so the freeze walk is a no-op), the per-request accessors (`getCollection`, `getEntry`, `resolveReference`), and the parsers underneath (frontmatter, markdown rendering, YAML including a sequence of 200 mappings)
