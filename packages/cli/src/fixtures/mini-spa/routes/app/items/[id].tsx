import { Image, definePage, notFound, type PageProps } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  params: v.object({ id: v.string() }),
  load: async ({ params }) => {
    const client = apiClient();
    try {
      const item = await client.request("GET /api/items/[id]", { params });
      return { item };
    } catch (error) {
      if (client.isDeclaredError("GET /api/items/[id]", error)) {
        return notFound();
      }
      throw error;
    }
  },
  render: "client",
  sitemap: ["/app/items/lamp", "/app/items/desk"],
  title: (props) => props.item.name,
});

export default function Item(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.item.name}</h1>
      <Image alt={props.item.name} src="item.png" />
    </main>
  );
}
