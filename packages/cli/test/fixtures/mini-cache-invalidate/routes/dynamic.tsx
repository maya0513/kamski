import { definePage, withCacheTags } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
cache: { tags: ["numbers"], ttlSeconds: 60 },
load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return withCacheTags({ n: ctx.counter.count }, ["dynamic:page"]);
},
});

export default function Dynamic(props: { n: number }) {
  return <p>dynamic count {props.n}</p>;
}
