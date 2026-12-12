# Field Notes

A kamski dogfooding application. See `../README.md` for the full matrix.

Field Notes is a fictional journal of slow landscape observation, and the
frontend-only member of the dogfooding split: it has no endpoints and no
`kamski.server.ts`. Articles and authors are content collections declared
in `kamski.content.ts`, and page `load` functions and the RSS feed read
the settled entries from the generated `.kamski/content.ts` instead of a
server `ctx`.

What it exercises:

- Content collections: twelve Markdown articles under
  `content/articles/` with schema-validated frontmatter (including a
  `tags` list), four author records as YAML data files under
  `content/authors/`, and a typed `reference("authors")` from each
  article to its author
- SSG pages with ctx-free `load` functions: the home page, the
  paginated article archive (`routes/articles/index.tsx` and
  `routes/articles/page/[page].tsx`, five articles per page), article
  pages with related articles, tag pages (`routes/tags/`), and author
  pages (`routes/authors/`); `getStaticPaths` enumerates the
  collections, and the dynamic pages declare `title` and `meta` as
  functions of their load props and answer `notFound()` outside the
  archive
- An SSR search page (`routes/search.tsx`) that reads the `q` query
  parameter, redirects a padded query to its canonical form, answers
  in Japanese when `Accept-Language` asks for it, and declares a page
  cache varying on both (`varyQuery: ["q"]`,
  `varyHeaders: ["accept-language"]`) over the default in-memory
  store, so the app still has no server file and no Cloudflare
  bindings
- Frontend middleware (`routes/_middleware.ts`) redirecting the
  legacy `/home` and `/feed` paths and stamping an `x-field-notes`
  header, and a declared CSP in `kamski.config.ts` that tightens
  `img-src` to `'self' data:` and sets `frame-ancestors 'none'`
- An RSS feed (`feeds/articles.ts`, served at `/articles.xml`) and a
  sitemap generated from the `site` config
- Image optimization through the `Image` component (`images/cover.png`,
  `images/notebook.png`)
- A plain Markdown page (`routes/about.md`) beside the component pages,
  a named layout slot (`<Slot name="aside">` on the home page, rendered
  by the layout only when a page fills it), and path builders in
  `data.ts` typed from the generated route table
  (`RouteParams<...>` from `@kamski-js/frontend/routes`)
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
