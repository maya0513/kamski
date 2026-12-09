import { type StaticPathsContext } from "@kamski-js/frontend";

export function getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "hello" } }];
}

export const mode = "ssg";

export function load() {
  return { fromHandler: "yes" };
}

export default function Post(props: { params: { slug: string }; fromHandler?: string }) {
  return (
    <p>
      post {props.params.slug} props {props.fromHandler}
    </p>
  );
}
