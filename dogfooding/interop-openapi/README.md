# interop-openapi

A standalone `@kamski-js/backend` API whose OpenAPI document is generated
from the endpoint declarations and fed to the external `openapi-typescript`
tool. The generated types are checked against the declarations themselves:
`test/type-assertions.ts` asserts exact type equality between the generated
`paths` types and `EndpointCallInput` / `EndpointCallOutput` of each
declaration, for outputs, request bodies, and path parameters, and the
CSRF header parameter. The query assertion pins the logical types the
document declares for coerced values, and the create operation asserts its
declared 201 status and error responses. Runtime tests drive the same declarations through the
backend test client, including the session login flow.

Endpoint declarations live one per file in `src/endpoints/`. The generate
step first collects them with `kamski-routes` into
`src/routes.generated.ts`, then writes the OpenAPI document from that table.
Adding an endpoint is adding a file.

```sh
pnpm --filter @kamski-dogfooding/interop-openapi run generate  # routes table + openapi.json + generated/api.d.ts
pnpm --filter @kamski-dogfooding/interop-openapi run typecheck # generate, then tsc (type assertions)
pnpm --filter @kamski-dogfooding/interop-openapi run test      # generate, then 100% coverage gate
pnpm --filter @kamski-dogfooding/interop-openapi run smoke
```

`src/routes.generated.ts`, `openapi.json`, and `generated/` are build
artifacts and are gitignored; the generate step recreates them. The demo login is `reader@example.com` /
`reading-card`, and the session secret is a fixed development value in
`src/books.ts`.
