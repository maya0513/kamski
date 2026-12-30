import { definePage, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
params: v.object({ slug: v.string() }),
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "hello" } }];
},
render: "static",
load() {
  return { fromHandler: "yes" };
},
});

export default function Post(props: { params: { slug: string }; fromHandler?: string }) {
  return (
    <p>
      post {props.params.slug} props {props.fromHandler}
    </p>
  );
}
