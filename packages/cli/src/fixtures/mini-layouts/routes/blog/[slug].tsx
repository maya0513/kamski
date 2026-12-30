import { definePage, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
params: v.object({ slug: v.string() }),
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "hello" } }];
},
});

export default function Post(props: { params: { slug: string } }) {
  return <p>layout post {props.params.slug}</p>;
}
