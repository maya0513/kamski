import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export const cache = { tags: ["numbers"], ttlSeconds: 60, varyQuery: ["q"] };

export function load({ ctx, request }: { ctx: AppCtx; request: Request }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count, q: new URL(request.url).searchParams.get("q") ?? "" };
}

export default function Search(props: { n: number; q: string }) {
  return (
    <p>
      search {props.q} count {props.n}
    </p>
  );
}
