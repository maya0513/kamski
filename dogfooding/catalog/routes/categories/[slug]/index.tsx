import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { categoryPage, categoryTrail, sortedCategories } from "../../../data.ts";
import type { AppCtx } from "../../../kamski.server.ts";
import { CategoryProducts } from "../../../components/CategoryProducts.tsx";

export const page = definePage({
  render: "static",
  getStaticPaths(_context: StaticPathsContext<AppCtx>) {
    return sortedCategories().map((entry) => ({ params: { slug: entry.id } }));
  },
  load({ ctx, params }: LoadContext<AppCtx>) {
    const trail = categoryTrail(params.slug ?? "");
    if (trail === undefined) {
      return notFound();
    }
    const firstPage = categoryPage(ctx.products, trail.entry.id, 1);
    return {
      children: trail.children,
      entry: trail.entry,
      page: firstPage.page,
      parent: trail.parent ?? null,
      products: firstPage.items,
      total: firstPage.total,
      totalPages: firstPage.totalPages,
    };
  },
  title: (props): string => `${props.entry.data.name} — Product Catalog`,
  meta: (props) => ({
    description: props.entry.data.description,
  }),
});

export default function CategoryPage(props: PageProps<typeof page>) {
  return <CategoryProducts {...props} />;
}
