import { definePage } from "@kamski-js/frontend";

export const page = definePage({
  meta: { description: "live description", ogImage: true },
  render: "server",
  title: "mini live",
});

export default function Live() {
  return <p>live only</p>;
}
