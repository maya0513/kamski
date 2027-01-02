import { definePage, Image, type LoadContext, type PageProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";
import { productsTag } from "../server/cache-tags.ts";

export const page = definePage({
  render: "server",
  cache: { tags: [productsTag], ttlSeconds: 60 },
  async load({ ctx }: LoadContext<AppCtx>) {
    const stock = await ctx.db.stockLevels();
    return {
      featuredProducts: ctx.products
        .map((product) => ({ ...product, stock: stock[product.slug] as number }))
        .filter((product) => product.stock > 0)
        .slice(0, 3),
    };
  },
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Corner Shop</h1>
      <p>
        A fictional neighborhood general store. We sell totes, mugs, notebooks, and one very serious
        desk lamp. Everything on this site is invented, including the shopkeeper.
      </p>
      <Image alt="The front window of the Corner Shop" loading="eager" src="corner-shop.png" />
      <section>
        <h2>On the shelves</h2>
        <ul>
          {props.featuredProducts.map((product) => (
            <li key={product.slug}>
              <a href={`/products/${product.slug}`}>{product.name}</a> — ¥{product.price}
            </li>
          ))}
        </ul>
        <p>
          <a href="/products">Browse every product</a>
        </p>
      </section>
    </main>
  );
}
