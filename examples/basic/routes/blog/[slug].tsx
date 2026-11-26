export function getStaticPaths() {
  return [
    { params: { slug: "hello-kamski" }, props: { from: "static props" } },
    { params: { slug: "why-islands" }, props: { from: "static props" } },
  ];
}

export default function Post(props: { params: { slug: string }; from: string }) {
  return (
    <main>
      <h1>post: {props.params.slug}</h1>
      <p>data from: {props.from}</p>
    </main>
  );
}
