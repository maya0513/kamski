import { definePage } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
load() {
  return { now: "now" };
},
});

export default function Live(props: { data: { now: string } }) {
  return <p>live {props.data.now}</p>;
}
