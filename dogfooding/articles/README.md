# Field Notes

A kamski dogfooding application. See `../README.md` for the full matrix.

Field Notes is a fictional journal of slow landscape observation, and the
frontend-only member of the dogfooding split: it has no endpoints and no
`kamski.server.ts`. Page `load` functions and the RSS feed read article
records directly from `data.ts` instead of a server `ctx`.

What it exercises:

- SSG pages (`routes/index.tsx`, `routes/articles/index.tsx`) with
  ctx-free `load` functions
- Markdown articles under `routes/articles/*.md`, kept in step with the
  records in `data.ts` by a test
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
