import { defineCacheTag, definePage } from "@kamski-js/frontend";

import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
cache: { tags: [defineCacheTag("numbers")], ttlSeconds: 60 },
load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count };
},
});

export default function Cached(props: { n: number }) {
  return <p>cached count {props.n}</p>;
}
