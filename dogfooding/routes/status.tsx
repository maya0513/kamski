import type { LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export const cache = { tags: ["park-status"], ttl: 300 };

export function load({ ctx }: { ctx: AppCtx }) {
  ctx.digVisitors += 1;
  return { openTrenches: 3, visitors: ctx.digVisitors };
}

export default function Status(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Park status</h1>
      <p>Open trenches: {props.openTrenches}</p>
      <p>
        Visitor counter: {props.visitors}. This page is cached with the tag "park-status", so the
        counter only moves when an administrator invalidates the tag.
      </p>
    </main>
  );
}
