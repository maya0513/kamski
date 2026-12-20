import type { CategoryEntry, Product } from "../data.ts";

export interface CategoryProductsProps {
  children: CategoryEntry[];
  entry: CategoryEntry;
  page: number;
  parent: CategoryEntry | null;
  products: Product[];
  total: number;
  totalPages: number;
}

function categoryHref(slug: string, page: number): string {
  return page === 1 ? `/categories/${slug}` : `/categories/${slug}/page/${page}`;
}

export function CategoryProducts(props: CategoryProductsProps) {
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
        {props.total} {props.total === 1 ? "product" : "products"} in this category.
      </p>
      <ul>
        {props.products.map((product) => (
          <li key={product.slug}>
            <a href={`/products/${product.slug}`}>{product.name}</a> — {product.subcategoryName},{" "}
            {product.material}, ¥{product.price}
          </li>
        ))}
      </ul>
      <p>
        {props.page > 1 ? (
          <a href={categoryHref(props.entry.id, props.page - 1)}>Previous page</a>
        ) : null}{" "}
        Page {props.page} of {props.totalPages}{" "}
        {props.page < props.totalPages ? (
          <a href={categoryHref(props.entry.id, props.page + 1)}>Next page</a>
        ) : null}
      </p>
    </main>
  );
}
