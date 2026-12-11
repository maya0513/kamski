import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export const cache = { tags: ["console-status"], ttlSeconds: 300 };

export function load({ ctx }: LoadContext<AppCtx>) {
  ctx.counters.statusViews += 1;
  return { generatedAt: Date.now(), views: ctx.counters.statusViews };
}

export default function Status(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Console status</h1>
      <p>All fictional systems are operational.</p>
      <p>
        Status views: {props.views}. Generated at: {props.generatedAt}. This page is cached with the
        tag "console-status", so the values only move when an administrator invalidates the tag.
      </p>
    </main>
  );
}
