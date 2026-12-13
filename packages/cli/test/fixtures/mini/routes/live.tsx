import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
});

export default function Live() {
  return <p>live only</p>;
}
