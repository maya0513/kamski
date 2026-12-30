import { defineCacheTag, definePage, type PageProps } from "@kamski-js/frontend";
import { items } from "../data.ts";

export const page = definePage({
  cache: { tags: [defineCacheTag("items")], ttlSeconds: 60 },
  load: () => ({ count: items.length }),
  render: "server",
  sitemap: true,
  title: "Status",
});

export default function Status(props: PageProps<typeof page>) {
  return <h1>{props.count} items</h1>;
}
