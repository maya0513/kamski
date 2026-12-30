import { defineCacheTag, definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  cache: { tags: [defineCacheTag("items")], ttlSeconds: 60, varyQuery: ["page"] },
  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),
  render: "server",
  searchParams: v.object({
    page: v.default(v.coerce.number({ int: true, min: 1 }), 1),
    tag: v.optional(v.array(v.string())),
  }),
  load({ params, searchParams }) {
    return { label: `${params.id}:${searchParams.page}:${(searchParams.tag ?? []).join(",")}` };
  },
});

export default function Item(props: { label: string }) {
  return <p>item {props.label}</p>;
}
