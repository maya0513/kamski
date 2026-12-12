# Field Notes

A kamski dogfooding application. See `../README.md` for the full matrix.

Field Notes is a fictional journal of slow landscape observation, and the
frontend-only member of the dogfooding split: it has no endpoints and no
`kamski.server.ts`. Articles and authors are content collections declared
in `kamski.content.ts`, and page `load` functions and the RSS feed read
the settled entries from the generated `.kamski/content.ts` instead of a
server `ctx`.

What it exercises:

- Content collections: Markdown articles under `content/articles/` with
  schema-validated frontmatter, author records as YAML data files under
  `content/authors/`, and a typed `reference("authors")` from each
  article to its author
- SSG pages (`routes/index.tsx`, `routes/articles/index.tsx`,
  `routes/articles/[slug].tsx`) with ctx-free `load` functions;
  `getStaticPaths` enumerates the article collection, and the article
  page declares `title` and `meta` as functions of its load props
- An RSS feed (`feeds/articles.ts`, served at `/articles.xml`) and a
  sitemap generated from the `site` config
- Image optimization through the `Image` component (`images/cover.png`,
  `images/notebook.png`)
- A layout, custom 404 and 500 pages, and client-side navigation
  (`clientNavigation` in `kamski.config.ts`, which declares no Cloudflare
  KV bindings)

```sh
pnpm run build
pnpm run typecheck
pnpm run test
pnpm exec vp check
pnpm run smoke
pnpm run smoke:workerd
pnpm run smoke:celld
```
