# Astro / Fresh / mizchi/sol / kamski comparison table

A comparison as of 2026-12-08. All four are web frameworks, but their foundations and reach differ. In relation to kamski: Astro is the reference for the skeleton, Fresh for the conventions of Node/package operation, and Sol for the philosophy of layer separation. Preact is not a comparison target; it appears throughout as the UI library that both Fresh and kamski use as a part.

| Aspect | Astro | Fresh | mizchi/sol | kamski |
|---|---|---|---|---|
| Category | Web framework | Web framework | Web framework | Web framework |
| Current version | 7 line (released 2026-06) | 2 line (2.0 in 2025, Vite integration at the entrance) | 0.22 line (experimental, API changes) | 0.10.1 |
| Maturity | Thick production record, commercial support and a huge integration ecosystem | Officially from Deno. Production adoptions exist; at the stable-release stage | Experimental stage. The author's personal development | Personal development. Real-project use is only the documentation site |
| Main language | TypeScript (.astro notation) | TypeScript | MoonBit (plus a TS/JSX authoring surface) | TypeScript |
| Runtime foundation | Node / various adapters | Deno | MoonBit → JS / Wasm, the Mars server foundation | Node, build is Vite |
| Positioning | Content-driven sites are the main battlefield; the server side is also possible | SSR full-stack for Deno, edge-leaning | SSR-first full-stack | Full-stack. A small framework that treats page rendering and endpoints as one app |
| Rendering model | Static by default, on-demand rendering per page, server islands | SSR is primary (rendered per request). Static-ization is limited | SSR is primary; SSG is separated into the sister package astra | Two modes per page, SSG / SSR. A page with `load` must declare `mode`; SSR pages and endpoints are carried by the runtime |
| Islands | A core concept. Hydration timing is specified with `client:*` directives | A core concept. Only parts placed in `islands/` send JS | A core concept. Loaded by Luna's per-module loader | A core concept. Loaded per module; the trigger can be omitted (default load) |
| Island state | Left to the UI framework side (mixing allowed) | Preact + @preact/signals | Luna's fine-grained signals, no virtual DOM | Preact + @preact/signals |
| Mixing UI frameworks | Allowed (React / Vue / Svelte / Solid / Preact, etc.) | Fixed to Preact | Fixed to Luna | Fixed to Preact |
| How pages are written | .astro (server-side script + template) | TSX. Page and handler are written in the same file | MoonBit, or TSX (Luna) | TSX (Preact function components, synchronous pure functions) |
| Routing | File-based | File-based | File-based | File-based, generates typed routes |
| Markdown | Content Collections / Content Layer, MDX allowed, schema validation | Not in the main body | Markdown sites on the astra side | .md pages only (no MDX, frontmatter is a restricted subset) |
| Data fetching | fetch inside components, Actions, holds up to a DB officially | The basic form is the handler fetching per request and passing to the page | Server Actions (with CSRF measures), middleware | `load` is the only data source (server-side, async). Pages are pure functions of props. The API is the backend's endpoint declarations |
| Middleware | Yes (multi-stage, scope can be specified) | Yes (chains, can pass values to pages via ctx.state) | Yes | A single file directly under the routes root only. Does not pass values to pages. Nesting decided not to be built |
| Streaming SSR | Yes | Mechanisms such as partial rendering (Partials) | Yes | Yes (`AsyncBoundary` and an explicit per-page opt-in) |
| Server actions | Yes (Actions) | No (form handling is received by handlers) | Yes (Server Actions, with CSRF measures) | No (form submissions are received by `load` and validated with `bindForm`) |
| Runtime shape | Adapter style (many: Node / Cloudflare / Vercel / Netlify, etc.) | Places where Deno runs (Deno Deploy, Docker, etc.). Fetch / Web-standard leaning | On Mars. A starter for Cloudflare Workers exists | A fetch-shaped core plus thin adapters (Node, Cloudflare Workers, Bun). Compatibility verified on celld (workerd) |
| Configuration | astro.config (defineConfig) | In the 2 line, no config file; leans on code (App assembly) and vite.config.ts | A plain object default-exported in sol.config.ts (the recommended shape) | kamski.config.ts (defineConfig) |
| dev / HMR | Vite-based, a thick dev toolbar etc. | Vite integration in the 2 line, HMR present | Its own CLI (sol) | Vite middlewareMode + prefresh. Island-only changes are HMR; structural changes are full reloads. State preservation verified in a real browser |
| Type and verification features | Content schema validation, typed routes, etc. | Deno's type checking is the foundation | The MoonBit type system itself is the foundation | A 100% test coverage gate; mutation testing with mutator (by mizchi) in diff mode when instructed; formal verification of the models of the serializer and the backend gate |
| Ecosystem | Many integrations, official and unofficial: sitemap / RSS / image optimization, etc. | The Deno / JSR ecosystem, a plugin style | Inside the Luna ecosystem (luna / astra / mars) | None (only the range that completes standalone) |

## Reading

- **Astro and kamski** share the skeleton of islands and zero JS by default, and sit at opposite extremes of scale. Astro is all-inclusive and keeps widening; kamski narrows data fetching to the single source `load`, states explicitly that it has no actions, and stays small.
- **Fresh and kamski** have a similar cast of parts, but the center of gravity of rendering is reversed. Fresh renders per request as its basis; kamski chooses SSG/SSR per page by declaration, and unifies data fetching on `load`. What kamski learned from Fresh is the making of packages and a CLI on the premise of Node/pnpm.
- **Sol and kamski** share the judgments of "separating the rendering and API layers" and "loading islands per module". The difference is the foundation: Sol goes to full-stack on the foundation of MoonBit's types and compilation; kamski stays in TypeScript and split the backend into a separate package's declaration style.
- kamski's position at this stage: Astro's skeleton re-cut with Sol's philosophy of separation, mounted on Node by Fresh's conventions, with its character in the thickness of verification. In record and ecosystem it is far behind Astro, but that is an intended range rather than a shortfall.

## Source notes

- The descriptions of Astro, Fresh, and Sol/Luna/astra are based on each project's public documentation (as of 2026) and on facts confirmed during kamski's design process. Fresh is described in its 2-line configuration and is not mixed with the 1 line. Sol is an experimental project, and its descriptions are liable to change.
- The descriptions of kamski are based on docs/design.md and the implementation as of 0.10.1.
