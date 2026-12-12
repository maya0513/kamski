import {
  Image,
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
  return ctx.products.map((product) => ({ params: { slug: product.slug } }));
}

export function load({ ctx, params }: LoadContext<AppCtx>) {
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
      <p>
        <a href="/products">Back to the catalog</a>
      </p>
    </main>
  );
}
