import { definePage, notFound, type LoadContext, type StaticPathsContext } from "@kamski-js/frontend";

const labels: Record<string, string> = { one: "first post" };

export const page = definePage({
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "one" } }];
},
render: "static",
load({ params }: LoadContext) {
  const slug = params.slug;
  const label = slug === undefined ? undefined : labels[slug];
  return label === undefined ? notFound() : { label };
},
});

export default function Post(props: { label?: string; params: { slug: string } }) {
  return (
    <article>
      post {props.params.slug} / {props.label ?? "no label"}
    </article>
  );
}
