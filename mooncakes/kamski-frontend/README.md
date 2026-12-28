# kamski-frontend

The server-side frontend for kamski (SPEC F-01..F-24, F-34/F-36):
page declarations, the Html builder, island markers, head merging,
CSP with the nonce seam, swap and spa protocols, static generation
and sitemap collection, the static file resolver, config
validation, the page cache runtime, form metadata, and the
generated client. JSX, hydration, and bundling are client and
build layers and are not here; a component is a plain function
from props to Html.

Render and navigation modes combine only as the declaration table
allows, and inert declarations (a cache on a static page, a client
script on a server page) are declaration errors. Text escapes by
default; raw markup enters only through `raw_trusted`, whose name
states the caller's obligation.

The page cache serves document responses for cache-declared server
pages with tag-generation snapshots. A CSP nonce source makes the
cache inert: nonce responses are per-request and are never stored.
A cache declaration without a backend is pending runtime wiring;
the runtime refuses an unpaired cache declaration or store.

The generated client reads backend declaration introspection plus
function names, so no parallel metadata exists to drift. SSE,
socket, and webhook endpoints are refused by kind. Mutation needs
JavaScript: there is no no-JS form post fallback.
