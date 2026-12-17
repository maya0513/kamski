import { definePage } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
});

export default function Live(props: { request: Request }) {
  const url = new URL(props.request.url);
  return (
    <p>
      live page {url.pathname} via {props.request.method}
    </p>
  );
}
