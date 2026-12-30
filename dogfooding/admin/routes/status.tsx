import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { consoleStatusTag } from "../server/cache-tags.ts";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  cache: { tags: [consoleStatusTag], ttlSeconds: 300 },
  load({ ctx }: LoadContext<AppCtx>) {
    ctx.counters.statusViews += 1;
    return { generatedAt: Date.now(), views: ctx.counters.statusViews };
  },
});

export default function Status(props: PageProps<typeof page>) {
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
