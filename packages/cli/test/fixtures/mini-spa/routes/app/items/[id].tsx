import { Image, definePage, notFound, type PageProps } from "@kamski-js/frontend";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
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
  title: (props) => props.item.name,
});

export default function Item(props: PageProps<typeof page>) {
  return <h1>{props.item.name}</h1>;
}
