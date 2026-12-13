import { definePage, type StaticPathsContext } from "@kamski-js/frontend";

export const page = definePage({
getStaticPaths(_context: StaticPathsContext) {
  return [{ params: { slug: "hello" } }];
},
});

export default function Post(props: { params: { slug: string } }) {
  return <p>layout post {props.params.slug}</p>;
}
