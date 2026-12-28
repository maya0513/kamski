# kamski-runtime

The integrated App for kamski (SPEC R-01..R-06). One App owns the
dispatch order — health, endpoints, static files, middleware,
pages — so callers never assemble it themselves. A bound endpoint
path answers in the endpoint stage including its JSON 404 for
unbound methods; middleware never sees health or endpoint
responses, and swap/spa requests suppress static files.

The builder is the one place cross-cutting declarations meet. It
checks GET/HEAD endpoint shapes against pages (read back through
backend declaration introspection), health paths against page
patterns, cache-declared pages against the page-cache store, and
that one site origin reaches backend and frontend. Health declared
directly on the router is not exposed by introspection, so the
health/page check covers health declared on the builder.

The page-cache adapter connects the stores PageCacheStore behind
the frontend seam: store failures become misses and retained
failure records, never hits; a failed tag bump poisons the tag so
its entries are not served until a bump succeeds. Bumping through
the App is the supported path — bumping the raw store bypasses
the adapter's generation mirror and poison set.

Middleware runs outer-first in declaration order, each `next`
runs downstream at most once per request, and a middleware panic
becomes a plain 500 outer middleware can replace.
