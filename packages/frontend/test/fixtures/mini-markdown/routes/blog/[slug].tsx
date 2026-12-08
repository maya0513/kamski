import type { RouteParams } from "@kamski-js/frontend/routes";

type Params = RouteParams<"/blog/[slug]">;

export function getStaticPaths() {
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
