import type { RouteParams } from "@kamski-js/frontend/routes";
import { type StaticPathsContext } from "@kamski-js/frontend";

type Params = RouteParams<"/blog/[slug]">;

export function getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "one" } satisfies Params }];
}

export const mode = "ssg";

export function load() {
  return { label: "first" };
}

export default function Post(props: { label: string; params: Params }) {
  return (
    <p>
      post {props.params.slug} / {props.label}
    </p>
  );
}
