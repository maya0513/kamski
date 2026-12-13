import { definePage, Image, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { categoryTree } from "../data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { CategoryTree } from "../components/CategoryTree.tsx";

export const page = definePage({
  render: "static",
  load({ ctx }: LoadContext<AppCtx>) {
    return {
      featured: ctx.products.filter((product) => product.featured),
      total: ctx.products.length,
      tree: categoryTree(ctx.products),
    };
  },
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Product Catalog</h1>
      <p>
        A fictional homeware catalog with {props.total} products across kitchen, lighting,
        furniture, textiles, and decor. Every item is invented; the prices are too.
      </p>
      <Image alt="The catalog showroom" loading="eager" src="catalog-hero.png" />
      <section>
        <h2>Featured products</h2>
        <ul>
          {props.featured.map((product) => (
            <li key={product.slug}>
              <a href={`/products/${product.slug}`}>{product.name}</a> — {product.categoryName} /{" "}
              {product.subcategoryName}, ¥{product.price}
            </li>
          ))}
        </ul>
        <p>
          <a href="/products">Browse the full catalog</a>
        </p>
      </section>
      <section>
        <h2>Categories</h2>
        <CategoryTree tree={props.tree} />
      </section>
    </main>
  );
}
