export function getStaticPaths() {
  return [{ params: { slug: "hello" }, props: { fromHandler: "yes" } }];
}

export default function Post(props: { params: { slug: string }; fromHandler?: string }) {
  return (
    <p>
      post {props.params.slug} props {props.fromHandler}
    </p>
  );
}
