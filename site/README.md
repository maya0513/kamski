# kamski documentation site

The site for kamski's design documentation, built with kamski itself (dogfooding). It sits in `site/` directly under the repository root rather than in `examples/` because it is not an example for users but the project's own site.

## Source of truth and the generation mechanism

The source of truth for the content is [`docs/design.md`](../docs/design.md); this site holds no body text of its own. `prepare.mjs` reads design.md and generates `routes/index.md` from the prelude and the table of contents, and `routes/<slug>.md` for each `##` section. The generated `routes/*.md` are not committed (`site/.gitignore`). The correspondence between section headings and slugs lives only in the `slugs` in `prepare.mjs`; when an unknown section is added to design.md, generation stops with an error. The only hand-written parts are the layout (`routes/_layout.tsx`) and the 404 page.

## Running it

After installing the dependencies at the repository root (`pnpm install`), run these in this directory.

- Build: `pnpm build` (page generation → `kamski build`)
- Production server (Node adapter): `pnpm start` (127.0.0.1:8080)
- Development server: `pnpm dev` (127.0.0.1:5173)

Building also generates the Cloudflare Workers output under `.kamski/cloudflare/`. Deployment is outside the framework's scope and is done with wrangler, celld, or the like.
