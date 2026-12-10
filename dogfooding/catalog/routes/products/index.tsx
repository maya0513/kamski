import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import ProductFilter from "../../islands/ProductFilter.tsx";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { products: ctx.products };
}

export default function Products(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Product catalog</h1>
      <p>
        Every product in the range. The list below is static; the filters query the catalog API as
        you type.
      </p>
      <ProductFilter products={props.products} />
    </main>
  );
}
