import { definePage, withCacheTags } from "@kamski-js/frontend";
import { dynamicPageTag, numbersTag } from "../cache-tags.ts";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "server",
cache: { tags: [numbersTag], ttlSeconds: 60 },
load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return withCacheTags({ n: ctx.counter.count }, [dynamicPageTag]);
},
});

export default function Dynamic(props: { n: number }) {
  return <p>dynamic count {props.n}</p>;
}
