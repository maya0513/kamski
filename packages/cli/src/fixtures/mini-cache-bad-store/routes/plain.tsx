import { definePage } from "@kamski-js/frontend";

import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count };
},
});

export default function Plain(props: { n: number }) {
  return <p>plain count {props.n}</p>;
}
