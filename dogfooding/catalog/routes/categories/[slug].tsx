import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { categoryTrail, productsInCategory, sortedCategories } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths(_context: StaticPathsContext<AppCtx>) {
  return sortedCategories().map((entry) => ({ params: { slug: entry.id } }));
}

export function load({ ctx, params }: LoadContext<AppCtx>) {
  const trail = categoryTrail(params.slug ?? "");
  if (trail === undefined) {
    return notFound();
  }
  return {
    children: trail.children,
    entry: trail.entry,
    parent: trail.parent ?? null,
    products: productsInCategory(ctx.products, trail.entry.id),
  };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.entry.data.name} — Product Catalog`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: props.entry.data.description,
});

export default function CategoryPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <p>
        <a href="/products">Catalog</a>
        {props.parent === null ? null : (
          <span>
            {" / "}
            <a href={`/categories/${props.parent.id}`}>{props.parent.data.name}</a>
          </span>
        )}
        {" / "}
        {props.entry.data.name}
      </p>
      <h1>{props.entry.data.name}</h1>
      <p>{props.entry.data.description}</p>
      {props.children.length === 0 ? null : (
        <ul>
          {props.children.map((child) => (
            <li key={child.id}>
              <a href={`/categories/${child.id}`}>{child.data.name}</a> — {child.data.description}
            </li>
          ))}
        </ul>
      )}
      <p>
        {props.products.length} {props.products.length === 1 ? "product" : "products"} in this
        category.
      </p>
      <ul>
        {props.products.map((product) => (
          <li key={product.slug}>
            <a href={`/products/${product.slug}`}>{product.name}</a> — {product.subcategoryName},{" "}
            {product.material}, ¥{product.price}
          </li>
        ))}
      </ul>
    </main>
  );
}
