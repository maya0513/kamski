export const mode = "ssr";

import { type StaticPathsContext } from "@kamski-js/frontend";

export function getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { id: "1" } }];
}

export default function Item(props: { params: { id: string } }) {
  return <p>item {props.params.id}</p>;
}
