# Product Catalog

A kamski dogfooding application. See `../README.md` for the full matrix.

Product Catalog is a fictional homeware catalog: twenty-four products
in a two-level category tree (five parent categories, ten
subcategories), served as static pages with a typed filter island
querying the catalog API.

What it exercises:

- Content collections: products and categories as JSON data files
  under `content/products/` and `content/categories/`; each product
  references its subcategory with `reference("categories")`, and each
  subcategory references its parent category the same way, so the
  hierarchy is declared in content and resolved in `data.ts`
- SSG pages with `getStaticPaths` through ctx: the home page with the
  category tree (the shared `components/CategoryTree.tsx`), the product list, one page per product with a
  category breadcrumb, and one page per category and subcategory
  (`routes/categories/[slug].tsx`) answering `notFound()` for unknown
  slugs
- Endpoint declarations with query validation (array, union, and
  coerce): `GET /api/products` filters by parent category,
  subcategory, material, price range, price band, stock, and name,
  and sorts by featured order, price, rating, or name;
  `GET /api/products/[slug]` answers one product or a 404 body, and
  the OpenAPI document is generated from the declarations
- A typed client island (`islands/ProductFilter.tsx`) driving those
  filters, image optimization, client navigation, frontend
  middleware redirecting the legacy `/catalog` path, and a declared
  CSP that tightens `img-src`, sets `worker-src 'none'`, and declares
  the value-less `block-all-mixed-content` directive

```sh
pnpm run build
pnpm run typecheck
pnpm run test
pnpm exec vp check
pnpm run smoke
pnpm run smoke:workerd
```
