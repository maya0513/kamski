import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export function load({ ctx }: LoadContext<AppCtx>) {
  return {
    featuredProducts: ctx.products.filter((product) => product.stock > 0).slice(0, 3),
  };
}

export default function Home(props: LoadProps<typeof load>) {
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
