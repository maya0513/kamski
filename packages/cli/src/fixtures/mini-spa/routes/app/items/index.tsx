import { definePage, type PageProps } from "@kamski-js/frontend";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  load: async () => {
    const output = await apiClient().request("GET /api/items");
    return { items: output.items };
  },
  render: "client",
  sitemap: true,
  title: "Items",
});

export default function Items(props: PageProps<typeof page>) {
  return (
    <ul>
      {props.items.map((item) => (
        <li key={item.id}>
          <a href={`/app/items/${item.id}`}>{item.name}</a>
        </li>
      ))}
    </ul>
  );
}
