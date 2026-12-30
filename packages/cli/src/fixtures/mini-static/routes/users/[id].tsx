import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
render: "server",
params: v.object({ id: v.string() }),
load({ params }: { params: Record<string, string> }) {
  return params.id === "7" ? { name: "Ada" } : {};
},
});

export default function User(props: {
  name?: string;
  params: { id: string };
  request: Request;
}) {
  return (
    <p>
      user {props.params.id}
      {props.name === undefined ? "" : ` name ${props.name}`} via {props.request.method}
    </p>
  );
}
