export function getStaticPaths() {
  return [{ params: { slug: "hello-kamski" } }, { params: { slug: "why-islands" } }];
}

export const mode = "ssg";

export function load() {
  return { from: "load" };
}

export default function Post(props: { params: { slug: string }; from: string }) {
  return (
    <main>
      <h1>post: {props.params.slug}</h1>
      <p>data from: {props.from}</p>
    </main>
  );
}
