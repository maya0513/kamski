import { endpoint, sse, v } from "@kamski-js/backend";
import { boardUpdates } from "../data.ts";
import type { AppCtx } from "../kamski.server.ts";

const update = v.object({ message: v.string(), when: v.string(), zone: v.string() });

const status = v.object({ openTasks: v.number(), when: v.string() });

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: sse({ status, update }),
    path: "/api/board/events",
  },
  async function* (_input, ctx: Readonly<AppCtx>) {
    let index = 0;
    for (;;) {
      const entry = boardUpdates[index % boardUpdates.length] as (typeof boardUpdates)[number];
      yield {
        data: { message: entry.message, when: new Date().toISOString(), zone: entry.zone },
        event: "update",
      };
      await sleep(800);
      yield {
        data: {
          openTasks: ctx.zones.reduce((total, zone) => total + zone.openTasks, 0),
          when: new Date().toISOString(),
        },
        event: "status",
      };
      await sleep(800);
      index += 1;
    }
  },
);
