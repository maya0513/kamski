# kamski cli (packages/cli)

The `kamski` command, `@kamski-js/cli`. It scaffolds apps and orchestrates the build and the dev server, composing the frontend, backend, and sibling packages. The dependency direction is one-way: cli composes every package.

## Essentials

- `kamski new <name>` scaffolds a full app: backend, content, core, frontend, i18n, stores, and validation as dependencies and this package as a devDependency, so the `kamski` command is available in the app.
- `kamski build` bundles the app, renders SSG pages, generates the typed client, content and i18n modules, images, sitemap and feeds, and the Cloudflare output under `.kamski/internal/cloudflare/`. App code imports the generated modules by their stable names `#kamski/client`, `#kamski/content`, `#kamski/i18n`, `#kamski/images`, and `#kamski/page-cache`, declared once in the app package.json as `"imports": { "#kamski/*": "./.kamski/*.ts" }`; the scaffold writes the declaration, and build, dev, and check verify it. A stylesheet from an external CSS tool such as Tailwind CSS is generated into the public directory before the build and guarded by the `requiredAssets` config declaration. Uncached images convert in parallel across worker threads when the default transformer is in use, with the worker count set to the smallest of the uncached image count, the parallelism the machine offers, and eight; each worker carries its own image codecs and holds the decoded image it is converting, so the bound of eight keeps conversion memory proportional to eight decoded images on machines with many threads. The variant cache under `node_modules/.cache/kamski/images/` serves later builds. The build collects the partial `validation.<code>` and `page.<name>` dictionary overrides, reports an unknown validation code or page text as a build error, and carries the page texts into the generated loader and server shell for the standard SPA page states.
- Declared plugins run in their named realms: the build bundles each plugin build module through a generated entry, produces its static file outputs in declaration order after the pages, feeds, sitemap, and OpenAPI document, and writes them into the output directory and the Cloudflare assets, while the generated server entry imports each plugin server module and composes its middleware around the app middleware and its hooks before the app hooks. The dev server produces the same plugin outputs on each rebuild, serves them with the generated files, and rebuilds structurally when a declared plugin module changes. The client boundary check keeps declared plugin modules and `kamski.config.ts` out of the browser bundle.
- `kamski dev` serves the app per request with HMR for island edits, browser-rendered page edits, and edits to shared modules the browser has loaded, so component state survives those edits, and with reloads for structural edits such as added or removed files, layout edits, and declaration file edits. `kamski start` serves the last build. `kamski check` reports whether the generated client matches the endpoint declarations.
- The programmatic entry points are the package index (`buildApp`, `checkAppClient`, `main`, `scaffoldProject`, `startDevServer`, `kamskiPlugin`) and the `./build`, `./dev`, and `./vite` subpaths. The Vite plugin is `kamskiPlugin` from `@kamski-js/cli/vite`.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/cli
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
