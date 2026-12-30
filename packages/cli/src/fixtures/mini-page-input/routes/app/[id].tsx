import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),
  render: "client",
  searchParams: v.object({ page: v.default(v.coerce.number({ int: true, min: 1 }), 1) }),
  load({ params, searchParams }) {
    return { label: `${params.id}:${searchParams.page}` };
  },
});

export default function AppItem(props: { label: string }) {
  return <p>app item {props.label}</p>;
}
