import type { LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

export const cache = { tags: ["visits"], ttl: 60 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.visits += 1;
  return { visits: ctx.visits };
}

export default function Cached(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>cached page</h1>
      <p>load の実行回数: {props.visits}（TTL の間は増えない）</p>
    </main>
  );
}
