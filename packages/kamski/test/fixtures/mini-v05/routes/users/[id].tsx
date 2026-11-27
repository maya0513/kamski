export const prerender = false;

export function getStaticPaths() {
  return [{ params: { id: "7" }, props: { name: "Ada" } }];
}

export default function User(props: {
  name?: string;
  params: { id: string };
  request: Request;
}) {
  return (
    <p>
      user {props.params.id}
      {props.name === undefined ? "" : ` name ${props.name}`} via {props.request.method}
    </p>
  );
}
