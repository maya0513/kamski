import { definePage } from "@kamski-js/frontend";

import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
cache: { tags: ["numbers"], ttlSeconds: 60, varyQuery: ["q"] },
load({ ctx, request }: { ctx: AppCtx; request: Request }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count, q: new URL(request.url).searchParams.get("q") ?? "" };
},
});

export default function Search(props: { n: number; q: string }) {
  return (
    <p>
      search {props.q} count {props.n}
    </p>
  );
}
