import {
  definePage,
  Image,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  params: v.object({ slug: v.string() }),
  getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
    return ctx.products.map((product) => ({ params: { slug: product.slug } }));
  },
  load({ ctx, params }: LoadContext<AppCtx, string, { slug: string }>) {
    const product = ctx.products.find((entry) => entry.slug === params.slug);
    if (product === undefined) {
      return notFound();
    }
    return { product };
  },
});

export default function ProductPage(props: PageProps<typeof page>) {
  const { product } = props;
  return (
    <main>
      <p>
        <a href="/products">Catalog</a> /{" "}
        <a href={`/categories/${product.category}`}>{product.categoryName}</a> /{" "}
        <a href={`/categories/${product.subcategory}`}>{product.subcategoryName}</a>
      </p>
      <h1>{product.name}</h1>
      <Image alt={`Photo of the ${product.name}`} src={product.image} />
      <dl>
        <dt>Category</dt>
        <dd>
          {product.categoryName} / {product.subcategoryName}
        </dd>
        <dt>Material</dt>
        <dd>{product.material}</dd>
        <dt>Price</dt>
        <dd>¥{product.price}</dd>
        <dt>Rating</dt>
        <dd>{product.rating} / 5</dd>
        <dt>Availability</dt>
        <dd>{product.stock > 0 ? `${product.stock} in stock` : "Out of stock"}</dd>
      </dl>
      <p>{product.description}</p>
      {product.stock === 0 ? (
        <form action={`/api/products/${product.slug}/stock-alert`} method="post">
          <label>
            Email for a restock alert <input name="email" required type="email" />
          </label>{" "}
          <button type="submit">Notify me</button>
        </form>
      ) : null}
      <p>
        <a href="/products">Back to the catalog</a>
      </p>
    </main>
  );
}
