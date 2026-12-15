# Glossary (terms as used in the comparison tables and in kamski's context)

Explanations of the terms that appear in the comparison tables (comparison.md) and in descriptions of kamski.

## Rendering and delivery

- **SSG (static site generation)**: a scheme where every page is made into an HTML file at build time. Delivery is just placing files, so it is fast and cheap, but the content is whatever it was at build time.
- **SSR (server-side rendering)**: a scheme where the server assembles the HTML each time a request arrives. It can reflect the data and the request at that moment, at the cost of server computation per request.
- **Render kind**: where a page renders, declared per page as `render: "static"` (at build time), `"server"` (per request), or `"client"` (in the browser). A page without a declaration renders statically, and a page with a `load` function declares its render kind explicitly. Static, server, and client pages mix freely in one app, and the API is carried by endpoint declarations in every case.
- **Navigation kind**: how a transition to a page happens, declared separately from the render kind as `navigation: "document"` (a normal document load), `"swap"` (the framework fetches the next page's HTML and swaps it in), or `"spa"` (the browser renders the next page itself). Swap navigation pairs with static and server rendering, SPA routing pairs with client rendering, and the config `swapNavigation` flag supplies the swap default for static and server pages.
- **SPA (single-page application) routing**: transitions where the browser renders each page from its own JavaScript chunk and updates the URL through the History API, keeping the surrounding layout in place. In kamski the server answers a browser-rendered page's URL with a shell document carrying the layout and an empty client root, and transitions inside the same layout chain and locale stay in the browser, and a transition that changes the layout chain loads a new document. A page or layout declares the loading, error, and not-found components for the browser-rendered pages under it, the framework supplies standard states with dictionary texts for the remaining pages, transitions move focus to the rendered heading or error alert, and language-switcher links in the kept layout follow the page currently shown.
- **On-demand rendering**: rendering after a request arrives. Nearly synonymous with SSR; in Astro it can be chosen per page.
- **Streaming SSR**: SSR that sends the parts of the HTML as they are ready, before the whole is assembled. Display can start without waiting for the heavy parts. In kamski it is used with `AsyncBoundary` and an explicit per-page opt-in.
- **Adapter**: a thin conversion layer that fits the framework's core to the conventions of the place it runs (Node, Cloudflare Workers, etc.). With the same core, changing the adapter changes where it runs.
- **Runtime**: in this context the word has two senses. (1) The environment that runs programs itself (Node, Deno, workerd, etc.). (2) In kamski's context, it often means the side of the machinery that remains after the build and processes requests (the core in `src/routing/runtime.ts` plus the adapters).

## Islands and state

- **Island architecture**: a design where the page as a whole is static HTML and only the parts that need interaction are made to move with JavaScript, as "islands". With no islands, the JS is zero.
- **Hydration**: attaching JavaScript behavior (reactions to clicks and the like) afterwards, in the browser, to the static HTML the server made. An island becomes touchable only once it is hydrated.
- **Per-module loading**: a scheme where each island is loaded as an independent JS file. Because there is no single large bundle for the whole page, the impact of adding or changing an island stays inside the island. Luna's and kamski's way.
- **Trigger**: the specification of when an island is loaded and activated (on load, when idle, when it comes into view, etc.). In kamski the default is load, and the specification can be omitted.
- **Virtual DOM**: a mechanism that holds the screen's structure as JavaScript objects and reflects only the differences into the real DOM. Preact's and React's way. Luna does not have one and updates the DOM directly with signals.
- **Signals**: containers of values where, when a value changes, only the displays using it are updated automatically. The tool of fine-grained reactivity adopted by @preact/signals and Luna.
- **useSignal**: a hook (function) for making a signal inside a Preact component. Often used to hold state in kamski's islands.
- **Hooks**: the family of fixed-shape functions for using state and side effects inside a component function (useState, useSignal, etc.).
- **Server islands**: an Astro feature where most of a page stays static and only some parts are rendered late, on the server. It exists to mix per-person parts into a static page.
- **Partials**: a Fresh mechanism for re-rendering and replacing only part of a page on the server, rather than the whole page.

## Pages and routing

- **File-based routing**: a scheme where the placement of folders and files itself becomes the URL structure — `routes/blog/[slug].tsx` corresponds to `/blog/<something>`.
- **Typed routes**: generating the types of URL strings and parameters automatically, so that nonexistent paths and wrongly typed parameters can be dropped by type checking. kamski generates them into `.kamski/types.d.ts`.
- **Frontmatter**: the settings block written at the top of a Markdown file, surrounded by `---`. Where metadata such as the title is placed. kamski frontmatter holds scalar values, one level of nested mapping, and block lists of scalars; a content collection validates the block against its declared schema at build time.
- **MDX**: an extended notation that lets JSX parts be embedded in Markdown. kamski pages use plain .md files.
- **Content Collections / Content Layer**: Astro's mechanisms for managing content such as Markdown as collections, validating the frontmatter shape with schemas and attaching types. kamski's content collections are declared in `kamski.content.ts`: each collection names a directory and a schema, the build validates every Markdown frontmatter block and every JSON or YAML data file against the schema, and the generated module imported as `#kamski/content` serves the settled entries with types derived from the declaration. A `reference(...)` field declares a typed id reference between collections, and the build checks that referenced entries exist.
- **Slot**: an opening left on the layout side, a place where the page side's content is fitted in. kamski has named slots (openings specified by `name`).
- **Layout**: the part for the outer frame common to all pages, such as the header and navigation. Only the contents (the slots) change per page.
- **Endpoint**: a URL that returns data (mainly JSON) rather than HTML. In kamski this is unified on the backend's declaration style: a `defineEndpoint()` declaration placed in `endpoints/` carries the URL, validation, and authentication. A leftover `routes/api/` directory is a build error that points at the migration path to endpoint declarations.
- **load**: an async function that prepares a page's data. It runs only on the server, receives `{ params, request, ctx }`, and returns the props to pass to the page. In kamski, data has exactly one source, `load`, and the page component itself stays a synchronous pure function.
- **Middleware**: common processing inserted before and after page handling. Used for things like checking authentication, rewriting headers, and short-circuit responses to specific paths. In kamski it is a single file at the routes root, applied to pages, static files, and 404s; values reach pages through `load`, and endpoints sit outside its scope.

## Servers and data

- **Fetch-shaped (core)**: the shape of a function that receives a request as a Web-standard `Request` object and returns a `Response`. Because it does not depend on Node-specific shapes, it can be carried over to Workers and the like. kamski's runtime core and Fresh's handler are of this lineage.
- **Handler**: a general name for a function that receives a request, processes it, and returns a response. In Fresh, the basic form is to write a handler in the same file as the page and fetch the data there to pass to the page.
- **Server Actions / Actions**: a mechanism where the framework automatically turns server-side functions that the client can call in a typed way into communication. For writing form submissions and update processing. Astro and Sol have them; in kamski, form submissions are endpoint declarations bound from the client with `client.form`.
- **Session**: a mechanism for remembering, on the server side, that accesses are "a series by the same person", such as a logged-in state. Usually made from a combination of a cookie and a storage place on the server side.
- **Bindings / env**: in Cloudflare Workers, the connection points for touching external services such as KV and D1 from a program. Passed via the `env` argument. In kamski the `env` reaches user code at exactly one point: on Workers, the generated entry hands it to `createCtx` in `kamski.server.ts` as its first argument. Pages, `load`, islands, and middleware never receive it. The adapter also reads the `ASSETS` binding from it for static file resolution.
- **KV / D1 / R2**: Cloudflare's storage services. KV is simple key-value storage, D1 is a SQLite-family database, R2 is file storage. In kamski, sessions live in memory, SQLite, or D1, and the page cache lives in memory, SQLite, KV, or D1: KV's eventual consistency fits a cache of renders the app produces again on a miss.
- **Backend**: in kamski, the backend package (`@kamski-js/backend`): endpoint declarations, dispatch, SSE, and OpenAPI generation.
- **Auth**: in kamski, the auth package (`@kamski-js/auth`): signed-cookie sessions, CSRF, and the login, OAuth, and passkey skeletons, composing backend endpoint declarations.
- **Stores**: in kamski, the stores package (`@kamski-js/stores`): the session, rate-limit, page-cache, auth-state, and object store contracts with their memory, SQLite, D1, KV, R2, and file implementations.
- **Frontend**: in kamski, the frontend package (`@kamski-js/frontend`): pages, islands, the serializer, and page caching. The frontend and backend compose into one app, and each also works on its own.
- **Content**: in kamski, the content package (`@kamski-js/content`): content collection declarations and typed entry access.
- **I18n**: in kamski, the i18n package (`@kamski-js/i18n`): locale configuration, localized paths, message dictionaries, and ICU formatting.
- **Images**: in kamski, the images package (`@kamski-js/images`): image decoding, resizing, and encoding for PNG, JPEG, and WebP.
- **Core**: in kamski, the core package (`@kamski-js/core`): the shared parts both sides build on — routing path and matching, D1 types, output declarations, and dispatch hooks.
- **Validation**: in kamski, the validation package (`@kamski-js/validation`): the purpose-built validator both sides declare schemas with.
- **CLI**: in kamski, the cli package (`@kamski-js/cli`): the `kamski` command, scaffolding, and build and dev orchestration. Dependencies point one way, from cli through the composing packages down to validation and images, which stand alone.

## Development and verification

- **HMR (hot module replacement)**: a mechanism that, when code is rewritten during development, reflects it by replacing only the changed modules, without reloading the whole page. The advantage is that the state of work in progress (input contents, counters) is not lost.
- **prefresh**: an HMR implementation for Preact. Combined with Vite's HMR, it performs replacement of Preact components and state preservation. Used by kamski's dev.
- **Vite middlewareMode**: a way of running Vite not as a standalone dev server but embedded inside another server. kamski's dev mounts Vite in this form on its own server.
- **Coverage**: how much of the code the tests pass through (statements, branches, functions, lines). kamski makes 100% on every metric a completion condition.
- **Mutation testing**: a technique for measuring the strength of tests by deliberately introducing small changes (mutations) into a program and seeing whether the tests notice (fail). A change that passes unnoticed is a "surviving mutant". kamski runs mizchi's mutator locally, in diff mode (targeting only the changes), when instructed.
- **Formal verification**: guaranteeing properties by mathematical proof rather than by tests. In kamski, Lean models of the serializer (the part that converts data into a transmittable form) and of the backend's validation and dispatch gate are verified.
- **Dogfooding**: using a tool you made on real-shaped work of your own. In this repository, seven fictional applications exercise the framework the way an outside user would.
- **Dry run**: an execution that only checks whether the procedure goes through, without actually performing it. `cf build --dry-run` checks only the correctness of the configuration and output, without building.

## Proper nouns in the neighborhood

- **Preact**: a lightweight React-compatible library (about 3 KB). It has a virtual DOM and Hooks, and is the UI foundation of Fresh and kamski.
- **Deno**: a JavaScript/TypeScript runtime distinct from Node. Fresh's foundation, made by Ryan Dahl, the author of celld.
- **MoonBit**: a programming language designed for the cloud/edge. The implementation language of Sol and Luna; strongly typed, and compiles to JS and Wasm.
- **Luna**: mizchi's UI library. No virtual DOM; it updates the DOM directly with signals. Sol's foundation.
- **astra**: mizchi's static site generation package. The SSG role was separated out of Sol and went into this. Suited to documentation sites.
- **Mars**: mizchi's MoonBit HTTP framework, influenced by Hono. Sol's server foundation.
- **Cloudflare Workers**: Cloudflare's edge execution service. Programs are placed in the shape of `export default { fetch }` and run at locations around the world. The execution engine's substance is workerd.
- **workerd**: the open-source implementation of the Workers execution engine. Cloudflare production also runs on it, and wrangler's local execution and celld use it too. kamski's runtime verification is done on workerd.
- **Workers Assets**: a mechanism for bundling static files with a Worker and serving them. Pulled from a Worker through the `env.ASSETS` binding. Used by kamski's Cloudflare adapter for static resolution.
- **celld**: a self-hosted implementation of Cloudflare Workers / Durable Objects (by Ryan Dahl and others of the Deno team). It lets you run a Workers-compatible environment using workerd on your own machine. kamski uses it as a compatibility target for verification.
- **cf**: Cloudflare's official CLI (the successor to wrangler as the standard CLI; kamski's scaffold pins the cf 1.x line). kamski generates a `cloudflare.config.ts` for the Worker it builds, and `cf build` / `cf dev` / `cf deploy` drive it.
- **wrangler**: Cloudflare's Workers dev server and bundler. It now runs underneath cf; kamski's generated Cloudflare output is driven through cf.
- **JSR**: the Deno-family package registry (the counterpart of npm for Deno). Fresh is distributed from here.

- **Internationalization (i18n)**: serving one app in several locales. kamski declares the locales in `kamski.config.ts`, carries the locale in the URL path, keeps UI text in per-locale dictionary files with typed keys, and gives content collections a locale dimension so one id reads each locale version of an entry. `hreflang` alternates, sitemap entries, and RSS feeds are generated per locale.
- **ICU MessageFormat**: a message syntax for localized text with placeholders for values, number and date formats, and plural and select branches chosen by locale rules. kamski formats it with its own implementation over `Intl`.
- **hreflang**: link elements naming the locale versions of a page for search engines, one per locale plus an `x-default` for the default locale version.
