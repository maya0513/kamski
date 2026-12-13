import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { categoryTree } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";
import ProductFilter from "../../islands/ProductFilter.tsx";
import { CategoryTree } from "../../components/CategoryTree.tsx";

export const page = definePage({
  render: "static",
  load({ ctx }: LoadContext<AppCtx>) {
    return { products: ctx.products, tree: categoryTree(ctx.products) };
  },
});

export default function Products(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Product catalog</h1>
      <p>
        Every product in the range. The list below is static; the filters query the catalog API as
        you type.
      </p>
      <section>
        <h2>Browse by category</h2>
        <CategoryTree tree={props.tree} />
      </section>
      <ProductFilter products={props.products} />
    </main>
  );
}
