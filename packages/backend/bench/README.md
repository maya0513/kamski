# Benchmarks

Run with `node bench/<name>.bench.ts`. The runner is mitata.

- **dispatch** — every request to an endpoint passes through the static dispatch table lookup and the gate (access check → requirement → validation → handler → response check). The cases reproduce the shape of examples/basic in a 14-row table: the 5 target rows plus 9 dummies of different shapes (to make the scanning cost realistic)
- **validator** — both the gate's input validation and response checking pass through the schema's `run`, so their unit cost is measured. Four shapes are looked at: a flat object, nesting plus an array, a union, and the failure case (issue assembly)
- **session** — looks at the addition of signed-cookie verification and of a dispatch composing the session/CSRF requirements. To match real requests, the bench builds a new Request each time (so as not to break the premise that the signature verification memoization is effective only for repetitions within the same request)
- **body** — looks at the cost of body reading (JSON including the size check, multipart). A larger body is used to see that the size check does not become a re-encoding of the whole body
- **hooks** — looks at the observation hooks' addition in three stages: unregistered, empty, and registered
- **openapi** — looks at the cost of build-time OpenAPI generation (not a runtime path)
- **sse** — looks at the cost of SSE event formatting and of streaming 100 events into a stream. Only the framework-side addition is measured here

The numbers swing per run on a shared machine, so compare by order of magnitude and shape (the same caution as in the frontend's bench/README.md).
