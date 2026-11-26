export function getStaticPaths() {
  return [{ params: { slug: "one" }, props: { label: "first post" } }];
}

export default function Post(props: { label?: string; params: { slug: string } }) {
  return (
    <article>
      post {props.params.slug} / {props.label ?? "no label"}
    </article>
  );
}
