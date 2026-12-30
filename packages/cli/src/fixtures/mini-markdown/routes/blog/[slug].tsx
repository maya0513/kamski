import type { RouteParams } from "@kamski-js/frontend/routes";
import { definePage, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

type Params = RouteParams<"/blog/[slug]">;

export const page = definePage({
params: v.object({ slug: v.string() }),
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "one" } satisfies Params }];
},
render: "static",
load() {
  return { label: "first" };
},
});

export default function Post(props: { label: string; params: Params }) {
  return (
    <p>
      post {props.params.slug} / {props.label}
    </p>
  );
}
