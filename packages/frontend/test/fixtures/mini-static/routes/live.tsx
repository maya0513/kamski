export const prerender = false;

export default function Live(props: { request: Request }) {
  const url = new URL(props.request.url);
  return (
    <p>
      live page {url.pathname} via {props.request.method}
    </p>
  );
}
