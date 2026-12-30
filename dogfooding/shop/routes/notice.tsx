import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { shopNoticeTag } from "../server/cache-tags.ts";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  cache: { tags: [shopNoticeTag], ttlSeconds: 300 },
  load({ ctx }: LoadContext<AppCtx>) {
    ctx.counters.noticeVisitors += 1;
    return { openHours: "9:00-19:00", visitors: ctx.counters.noticeVisitors };
  },
});

export default function Notice(props: PageProps<typeof page>) {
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
