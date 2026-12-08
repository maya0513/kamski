export const mode = "ssr";

export function load() {
  return { now: "now" };
}

export default function Live(props: { data: { now: string } }) {
  return <p>live {props.data.now}</p>;
}
