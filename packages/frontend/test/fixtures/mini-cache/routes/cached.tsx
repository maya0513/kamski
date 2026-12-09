import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export const cache = { tags: ["numbers"], ttl: 60 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count };
}

export default function Cached(props: { n: number }) {
  return <p>cached count {props.n}</p>;
}
