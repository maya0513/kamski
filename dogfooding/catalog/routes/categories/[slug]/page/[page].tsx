import {
  definePage,
  extraPageNumbers,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { categoryPage, categoryTrail, sortedCategories } from "../../../../data.ts";
import type { AppCtx } from "../../../../kamski.server.ts";
import { v } from "@kamski-js/validation";
import { CategoryProducts } from "../../../../components/CategoryProducts.tsx";

export const page = definePage({
  render: "static",
  params: v.object({ page: v.coerce.number({ int: true, min: 2 }), slug: v.string() }),
  getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
    return sortedCategories().flatMap((entry) => {
      const { totalPages } = categoryPage(ctx.products, entry.id, 1);
      return extraPageNumbers(totalPages).map((page) => ({
        params: { page: String(page), slug: entry.id },
      }));
    });
  },
  load({ ctx, params }: LoadContext<AppCtx, string, { page: number; slug: string }>) {
    const trail = categoryTrail(params.slug);
    const requested = params.page;
    if (trail === undefined) {
      return notFound();
    }
    const result = categoryPage(ctx.products, trail.entry.id, requested);
    if (requested > result.totalPages) {
      return notFound();
    }
    return {
      children: trail.children,
      entry: trail.entry,
      page: result.page,
      parent: trail.parent ?? null,
      products: result.items,
      total: result.total,
      totalPages: result.totalPages,
    };
  },
  title: (props): string => `${props.entry.data.name} page ${props.page} — Product Catalog`,
  meta: (props) => ({
    description: props.entry.data.description,
  }),
});

export default function CategoryPagedPage(props: PageProps<typeof page>) {
  return <CategoryProducts {...props} />;
}
