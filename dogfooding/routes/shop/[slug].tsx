import { Image, notFound, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";

export const mode = "ssr";

export function load({ ctx, params }: { ctx: AppCtx; params: Record<string, string> }) {
  const product = ctx.products.find((entry) => entry.slug === params.slug);
  if (product === undefined) {
    return notFound();
  }
  return { product };
}

export default function ProductPage(props: LoadProps<typeof load>) {
  const { product } = props;
  return (
    <main>
      <h1>{product.name}</h1>
      <Image alt={product.name} src={product.image} />
      <p>{product.description}</p>
      <dl>
        <dt>Price</dt>
        <dd>¥{product.price}</dd>
        <dt>Category</dt>
        <dd>{product.category}</dd>
        <dt>Stock</dt>
        <dd>{product.stock > 0 ? `${product.stock} available` : "out of stock"}</dd>
      </dl>
      <AddToCart name={product.name} slug={product.slug} stock={product.stock} />
      <p>
        <a href="/shop">Back to the shop</a>
      </p>
    </main>
  );
}
