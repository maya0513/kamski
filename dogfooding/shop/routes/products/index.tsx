import {
  definePage,
  Image,
  pageHref,
  withCacheTags,
  type LoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../../kamski.server.ts";
import AddToCart from "../../islands/AddToCart.tsx";
import { productTag } from "../../server/cache-tags.ts";

type ProductSort = "featured" | "name" | "price-asc" | "price-desc";

interface ProductsSearch {
  category: string[];
  q: string;
  sort: ProductSort;
}

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  cache: { ttlSeconds: 60, varyQuery: ["category", "q", "sort"] },
  searchParams: v.object(
    {
      category: v.default(v.array(v.string()), []),
      q: v.default(v.string(), ""),
      sort: v.default(
        v.union([
          v.literal("featured"),
          v.literal("name"),
          v.literal("price-asc"),
          v.literal("price-desc"),
        ]),
        "featured",
      ),
    },
    { strict: true },
  ),
  async load({ ctx, searchParams }: LoadContext<AppCtx, string, Record<never, never>, ProductsSearch>) {
    const stock = await ctx.db.stockLevels();
    const query = searchParams.q.trim().toLowerCase();
    const filtered = ctx.products
      .map((product) => ({ ...product, stock: stock[product.slug] as number }))
      .filter(
        (product) =>
          (searchParams.category.length === 0 ||
            searchParams.category.includes(product.category)) &&
          (query === "" ||
            `${product.name} ${product.description} ${product.category}`
              .toLowerCase()
              .includes(query)),
      );
    const products = [...filtered].sort((a, b) => {
      if (searchParams.sort === "name") {
        return a.name.localeCompare(b.name);
      }
      if (searchParams.sort === "price-asc") {
        return a.price - b.price;
      }
      if (searchParams.sort === "price-desc") {
        return b.price - a.price;
      }
      return 0;
    });
    return withCacheTags(
      {
        categories: [...new Set(ctx.products.map((product) => product.category))].sort(),
        products,
        q: searchParams.q,
        selectedCategories: searchParams.category,
        sort: searchParams.sort,
        total: ctx.products.length,
      },
      products.map((product) => productTag.for({ slug: product.slug })),
    );
  },
});

export default function Products(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Products</h1>
      <p>
        Prices include tax. Stock counts are cached per product and refreshed when an order
        changes them. Showing{" "}
        {props.products.length} of {props.total} products.
      </p>
      <form action="/products" method="get">
        <fieldset>
          <legend>Category</legend>
          {props.categories.map((category) => (
            <label key={category}>
              <input
                checked={props.selectedCategories.includes(category)}
                name="category"
                type="checkbox"
                value={category}
              />{" "}
              {category}
            </label>
          ))}
        </fieldset>
        <p>
          <label>
            Search <input defaultValue={props.q} name="q" type="search" />
          </label>{" "}
          <label>
            Sort{" "}
            <select name="sort">
              <option selected={props.sort === "featured"} value="featured">
                Featured
              </option>
              <option selected={props.sort === "name"} value="name">
                Name
              </option>
              <option selected={props.sort === "price-asc"} value="price-asc">
                Price, low to high
              </option>
              <option selected={props.sort === "price-desc"} value="price-desc">
                Price, high to low
              </option>
            </select>
          </label>{" "}
          <button type="submit">Filter products</button>
        </p>
      </form>
      <p>
        <a href={pageHref(page, "/products")}>All products</a>{" "}
        {props.categories.map((category) => (
          <span key={category}>
            <a href={pageHref(page, "/products", { searchParams: { category: [category] } })}>
              {category}
            </a>{" "}
          </span>
        ))}
      </p>
      {props.products.length === 0 ? (
        <p>No products match that filter.</p>
      ) : (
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
      )}
    </main>
  );
}
