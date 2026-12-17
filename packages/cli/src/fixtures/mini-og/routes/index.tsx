import { definePage } from "@kamski-js/frontend";

export const page = definePage({
  meta: { description: "home description", ogImage: true },
  render: "static",
  title: "mini home",
});

export default function Home() {
  return <h1>mini home</h1>;
}
