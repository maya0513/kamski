import type { LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

/**
 * 明示キャッシュの例：このページは cache を宣言しているため、
 * TTL（60秒）の間は load を再実行せず、描画結果をメモリから返す。
 * Authorization / Cookie ヘッダのある要求では宣言があっても
 * キャッシュを使わない（安全側の規則）。
 */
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
