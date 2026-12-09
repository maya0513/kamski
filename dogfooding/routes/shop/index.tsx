import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { products: ctx.products };
}

export default function Shop(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Shop</h1>
      <p>
        Plush, books, and one very serious skeleton model. Prices include tax; shipping is a flat
        ¥500, waived for members who visit in person and carry things themselves.
      </p>
      <ul>
        {props.products.map((product) => (
          <li key={product.slug}>
            <Image alt={product.name} src={product.image} />
            <p>
              <a href={`/shop/${product.slug}`}>{product.name}</a> — ¥{product.price} (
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
