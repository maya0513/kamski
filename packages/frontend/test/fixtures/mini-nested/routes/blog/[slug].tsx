import { notFound } from "@kamski-js/frontend";

const labels: Record<string, string> = { one: "first post" };

export function getStaticPaths() {
  return [{ params: { slug: "one" } }];
}

export const mode = "ssg";

export function load({ params }: { params: { slug: string } }) {
  const label = labels[params.slug];
  return label === undefined ? notFound() : { label };
}

export default function Post(props: { label?: string; params: { slug: string } }) {
  return (
    <article>
      post {props.params.slug} / {props.label ?? "no label"}
    </article>
  );
}
