import { definePage, type StaticPathsContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "static",
params: v.object({ name: v.string() }),
getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
  return ctx.names.map((name) => ({ params: { name } }));
},
load({ ctx, params }: { ctx: AppCtx; params: { name: string } }) {
  return { label: ctx.names.includes(params.name) ? `member ${params.name}` : "unknown" };
},
});

export default function MemberPage(props: { label: string }) {
  return <p>{props.label}</p>;
}
