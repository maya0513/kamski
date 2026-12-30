export const page = definePage({
render: "server",
params: v.object({ id: v.string() }),
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { id: "1" } }];
},
});

import { definePage, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export default function Item(props: { params: { id: string } }) {
  return <p>item {props.params.id}</p>;
}
