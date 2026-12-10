import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";

export const mode = "ssr";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { products: ctx.products };
}

export default function Products(props: LoadProps<typeof load>) {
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
