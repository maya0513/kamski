export function getStaticPaths() {
  return [{ params: { slug: "hello" } }];
}

export default function Post(props: { params: { slug: string } }) {
  return <p>layout post {props.params.slug}</p>;
}
