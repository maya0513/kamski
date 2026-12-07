import { AsyncBoundary } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;
export const streaming = true;

export const cache = { tags: ["stream"], ttl: 60 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.count += 1;
  return { n: ctx.count };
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
