export const page = definePage({
mode: "ssr",
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { id: "1" } }];
},
});

import { definePage, type StaticPathsContext } from "@kamski-js/frontend";

export default function Item(props: { params: { id: string } }) {
  return <p>item {props.params.id}</p>;
}
