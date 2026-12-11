import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export const cache = { tags: ["shop-notice"], ttlSeconds: 300 };

export function load({ ctx }: LoadContext<AppCtx>) {
  ctx.counters.noticeVisitors += 1;
  return { openHours: "9:00-19:00", visitors: ctx.counters.noticeVisitors };
}

export default function Notice(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Shop notice</h1>
      <p>Open hours: {props.openHours}, every day.</p>
      <p>
        Notice counter: {props.visitors}. This page is cached with the tag "shop-notice", so the
        counter only moves when an administrator invalidates the tag.
      </p>
    </main>
  );
}
