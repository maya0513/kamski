import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
load() {
  return { now: "now" };
},
});

export default function Live(props: { data: { now: string } }) {
  return <p>live {props.data.now}</p>;
}
