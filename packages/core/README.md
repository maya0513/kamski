# kamski core (packages/core)

kamski's shared parts, `@kamski-js/core`. The backend and the frontend both build on this package, and the dependency direction is one-way: cli → frontend / backend → core.

## Essentials

- The validator `v` (Standard Schema compliant) lives here, with `makeSchema` for hand-written schemas. Endpoint declarations, content collection schemas, and the generated client all read the same schema descriptions, so a schema written once validates on every side. A validation issue carries its `path`, a stable `code`, an English `message` rendered from the message catalog (`validationMessageTemplates`), and the `params` the message renders from; the frontend renders dictionary overrides (`validation.<code>`) from those params in the page locale.
- Routing path parsing (`parsePath`, `Segment`) and segment matching (`matchSegments`, `splitPath`) live here, shared by the backend dispatch table and the frontend router. The return path helpers live here as well: `isSafeReturnPath`, `safeReturnPath`, `optionalReturnPath`, `withReturnPath`, and `signInPath` validate same-origin return destinations and build the sign-in path that carries the current path and query through re-authentication.
- Output declarations (`multipart`, `raw`, `sse`, `withResponse`) and their type guards live here, so the backend dispatcher and the frontend typed client agree on the declared shapes.
- The observation hooks (`DispatchHooks` and its notification implementation), the D1 structural types (a prepared statement declares `bind`, `first`, `all`, and `run`, with `all<T>()` answering `{ results: T[] }`), the OpenAPI options type, and the body field shape type live here.
- The Node transport (`listen`, and the Node ↔ fetch conversions) is the `./node` subpath, shared by the backend and frontend Node adapters.
- The SQLite foundations are the `./sqlite` subpath: the driver over Node's built-in SQLite and the per-table schema versioning (`kamski_schema_versions`) that the backend session store and the frontend page-cache store share, so one database file can carry both stores.
- The parts that only generated code and the sibling packages import are separated into the `./internal` subpath and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/core
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
