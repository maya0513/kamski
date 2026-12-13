import { definePage, type StaticPathsContext } from "@kamski-js/frontend";

export const page = definePage({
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
