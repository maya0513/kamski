import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.count += 1;
  return { n: ctx.count };
}

export default function Plain(props: { n: number }) {
  return <p>plain count {props.n}</p>;
}
