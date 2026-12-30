import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  getStaticPaths() {
    return [{ params: { id: "2" } }];
  },
  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),
  render: "static",
  load({ params }) {
    return { label: `post ${params.id}` };
  },
});

export default function Post(props: { label: string }) {
  return <p>{props.label}</p>;
}
