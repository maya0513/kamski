import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ id: v.string() }),
  render: "static",
});

export default function ById() {
  return <p>by id</p>;
}
