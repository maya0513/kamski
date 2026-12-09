import { type StaticPathsContext } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
  return ctx.names.map((name) => ({ params: { name } }));
}

export function load({ ctx, params }: { ctx: AppCtx; params: Record<string, string> }) {
  return { label: ctx.names.includes(params.name) ? `member ${params.name}` : "unknown" };
}

export default function MemberPage(props: { label: string }) {
  return <p>{props.label}</p>;
}
