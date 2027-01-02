import { definePage, Image, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";
import { v } from "@kamski-js/validation";
import { productTag } from "../../server/cache-tags.ts";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  params: v.object({ slug: v.string() }),
  cache: { tags: [productTag], ttlSeconds: 60 },
  async load({ ctx, params }: LoadContext<AppCtx, string, { slug: string }>) {
    const product = ctx.products.find((entry) => entry.slug === params.slug);
    if (product === undefined) {
      return notFound();
    }
    const stock = await ctx.db.stockLevels();
    return { product: { ...product, stock: stock[product.slug] as number } };
  },
});

export default function ProductPage(props: PageProps<typeof page>) {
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
        <a href="/products">Back to the products</a>
      </p>
    </main>
  );
}
