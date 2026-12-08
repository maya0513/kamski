export const mode = "ssr";

export function getStaticPaths() {
  return [{ params: { id: "1" } }];
}

export default function Item(props: { params: { id: string } }) {
  return <p>item {props.params.id}</p>;
}
