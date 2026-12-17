import { definePage } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
});

export default function Live() {
  return <p>live only</p>;
}
