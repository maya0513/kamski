# kamski core (packages/core)

kamski's shared parts, `@kamski-js/core`. The backend, the frontend, and the sibling packages build on this package, and the dependency direction is one-way toward validation, which core builds on.

## Essentials

- Routing path parsing (`parsePath`, `Segment`) and segment matching (`matchSegments`, `splitPath`) live here, shared by the backend dispatch table and the frontend router. The return path helpers live here as well: `isSafeReturnPath`, `safeReturnPath`, `optionalReturnPath`, `withReturnPath`, and `signInPath` validate same-origin return destinations and build the sign-in path that carries the current path and query through re-authentication.
- Output declarations (`multipart`, `raw`, `sse`, `withResponse`) and their type guards live here, so the backend dispatcher and the frontend typed client agree on the declared shapes.
- The observation hooks (`DispatchHooks` and its notification implementation), the D1 structural types (a prepared statement declares `bind`, `first`, `all`, and `run`, with `all<T>()` answering `{ results: T[] }`), the OpenAPI options type, and the body field shape type live here.
- The Node transport (`listen`, and the Node ↔ fetch conversions) is the `./node` subpath, shared by the backend and frontend Node adapters.
- The parts that only generated code and the sibling packages import are separated into the `./internal` subpath and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/core
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
