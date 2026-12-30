import { definePage, notFound, type LoadContext, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

const labels: Record<string, string> = { one: "first post" };

export const page = definePage({
params: v.object({ slug: v.string() }),
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "one" } }];
},
render: "static",
load({ params }: LoadContext<unknown, string, { slug: string }>) {
  const label = labels[params.slug];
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
