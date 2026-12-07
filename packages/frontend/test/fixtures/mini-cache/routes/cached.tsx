import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

export const cache = { tags: ["numbers"], ttl: 60 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.count += 1;
  return { n: ctx.count };
}

export default function Cached(props: { n: number }) {
  return <p>cached count {props.n}</p>;
}
