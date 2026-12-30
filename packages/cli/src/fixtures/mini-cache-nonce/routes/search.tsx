import { defineCacheTag, definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
cache: { tags: [defineCacheTag("numbers")], ttlSeconds: 60, varyQuery: ["q"] },
searchParams: v.object({ q: v.default(v.string(), "") }),
load({ ctx, searchParams }: { ctx: AppCtx; searchParams: { q: string } }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count, q: searchParams.q };
},
});

export default function Search(props: { n: number; q: string }) {
  return (
    <p>
      search {props.q} count {props.n}
    </p>
  );
}
