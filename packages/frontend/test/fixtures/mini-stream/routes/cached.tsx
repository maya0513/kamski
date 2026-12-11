import { AsyncBoundary } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";
export const streaming = true;

export const cache = { tags: ["stream"], ttlSeconds: 60 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.counter.count += 1;
  return { n: ctx.counter.count };
}

export default function Cached(props: { n: number }) {
  return (
    <>
      <p>stream cached count {props.n}</p>
      <AsyncBoundary fallback={<p>loading cached</p>}>
        {() => Promise.resolve(<p>cached async content</p>)}
      </AsyncBoundary>
    </>
  );
}
