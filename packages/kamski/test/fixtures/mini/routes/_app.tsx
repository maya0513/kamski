import type { ComponentChildren } from "preact";

export default function App(props: { children?: ComponentChildren }) {
  return <div data-app="mini">{props.children}</div>;
}
