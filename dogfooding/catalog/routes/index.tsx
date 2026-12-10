import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return {
    featured: ctx.products.filter((product) => product.featured),
    total: ctx.products.length,
  };
}

export default function Home(props: LoadProps<typeof load>) {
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
              <a href={`/products/${product.slug}`}>{product.name}</a> — {product.category}, ¥
              {product.price}
            </li>
          ))}
        </ul>
        <p>
          <a href="/products">Browse the full catalog</a>
        </p>
      </section>
    </main>
  );
}
