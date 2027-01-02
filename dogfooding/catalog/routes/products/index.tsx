import { definePage, paginate, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { categoryTree, PRODUCTS_PER_PAGE } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";
import ProductFilter from "../../islands/ProductFilter.tsx";
import { CategoryTree } from "../../components/CategoryTree.tsx";

export const page = definePage({
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  load({ ctx }: LoadContext<AppCtx>) {
    const firstPage = paginate(ctx.products, { page: 1, perPage: PRODUCTS_PER_PAGE });
    return {
      products: firstPage.items,
      total: firstPage.total,
      totalPages: firstPage.totalPages,
      tree: categoryTree(ctx.products),
    };
  },
});

export default function Products(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Product catalog</h1>
      <p>
        Every product in the range: {props.total} products across kitchen, lighting, furniture,
        textiles, and decor. The list below starts with the first page; the filters query the
        catalog API as you type.
      </p>
      <section>
        <h2>Browse by category</h2>
        <CategoryTree tree={props.tree} />
      </section>
      <ProductFilter products={props.products} total={props.total} totalPages={props.totalPages} />
    </main>
  );
}
