import { definePage } from "@kamski-js/frontend";

export const page = definePage({
getStaticPaths() {
  return [{ params: { id: "1" } }, { params: { id: "2" } }];
},
});

export function GET(context: { params: Record<string, string> }) {
  return Response.json({ id: context.params.id });
}
