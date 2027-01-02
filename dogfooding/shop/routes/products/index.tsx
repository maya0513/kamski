import { definePage, Image, type LoadContext, type PageProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  async load({ ctx }: LoadContext<AppCtx>) {
    const stock = await ctx.db.stockLevels();
    return {
      products: ctx.products.map((product) => ({
        ...product,
        stock: stock[product.slug] as number,
      })),
    };
  },
});

export default function Products(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Products</h1>
      <p>Prices include tax. Stock counts are live, straight from the shelf.</p>
      <ul>
        {props.products.map((product) => (
          <li key={product.slug}>
            <Image alt={product.name} src={product.image} />
            <p>
              <a href={`/products/${product.slug}`}>{product.name}</a> — ¥{product.price} (
              {product.category})
            </p>
            <p>{product.description}</p>
            <AddToCart name={product.name} slug={product.slug} stock={product.stock} />
          </li>
        ))}
      </ul>
    </main>
  );
}
