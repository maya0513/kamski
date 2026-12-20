import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { categoryPage, categoryTrail, sortedCategories } from "../../../../data.ts";
import type { AppCtx } from "../../../../kamski.server.ts";
import { CategoryProducts } from "../../../../components/CategoryProducts.tsx";

export const page = definePage({
  render: "static",
  getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
    return sortedCategories().flatMap((entry) => {
      const { totalPages } = categoryPage(ctx.products, entry.id, 1);
      return Array.from({ length: totalPages - 1 }, (_value, index) => ({
        params: { page: String(index + 2), slug: entry.id },
      }));
    });
  },
  load({ ctx, params }: LoadContext<AppCtx>) {
    const trail = categoryTrail(params.slug ?? "");
    const raw = params.page ?? "";
    const requested = Number(raw);
    if (trail === undefined || !/^\d+$/u.test(raw) || requested < 2) {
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
