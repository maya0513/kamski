import {
  definePage,
  notFound,
  type LoadContext,
  type PageProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { browsePaths, browseTrail } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "static",
  params: v.object({ path: v.array(v.string()) }),
  getStaticPaths(_context: StaticPathsContext<AppCtx>) {
    return browsePaths().map((segments) => ({ params: { path: segments } }));
  },
  load({ ctx, params }: LoadContext<AppCtx, string, RouteParams<"/browse/[...path]">>) {
    const browse = browseTrail(ctx.products, params.path);
    if (browse === undefined) {
      return notFound();
    }
    return browse;
  },
  title: (props): string =>
    props.trail.length === 0
      ? "Browse — Product Catalog"
      : `${props.trail.map((entry) => entry.data.name).join(" / ")} — Product Catalog`,
  meta: (props) => ({
    description:
      props.trail.at(-1)?.data.description ?? "Browse the catalog by category and subcategory.",
  }),
});

export default function BrowsePage(props: PageProps<typeof page>) {
  const current = props.trail.at(-1);
  return (
    <main>
      <p>
        <a href="/browse">Browse</a>
        {props.trail.map((entry, index) => (
          <span key={entry.id}>
            {" / "}
            {index === props.trail.length - 1 ? (
              entry.data.name
            ) : (
              <a href={`/browse/${entry.id}`}>{entry.data.name}</a>
            )}
          </span>
        ))}
      </p>
      <h1>{current === undefined ? "Browse the catalog" : current.data.name}</h1>
      <p>
        {current === undefined
          ? "Every category in the catalog, with its subcategories one level down."
          : current.data.description}
      </p>
      {props.nodes.length === 0 ? null : (
        <ul>
          {props.nodes.map((node) => (
            <li key={node.entry.id}>
              <a href={node.href}>{node.entry.data.name}</a> ({node.count}) —{" "}
              {node.entry.data.description}
            </li>
          ))}
        </ul>
      )}
      <p>
        {props.total} {props.total === 1 ? "product" : "products"} in this part of the catalog.
        {current === undefined ? null : (
          <span>
            {" "}
            <a href={`/categories/${current.id}`}>See every product in {current.data.name}</a>
          </span>
        )}
      </p>
      <ul>
        {props.products.map((product) => (
          <li key={product.slug}>
            <a href={`/products/${product.slug}`}>{product.name}</a> — {product.categoryName} /{" "}
            {product.subcategoryName}, ¥{product.price}
          </li>
        ))}
      </ul>
    </main>
  );
}
