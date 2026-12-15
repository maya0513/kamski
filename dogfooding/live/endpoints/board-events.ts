import { defineEndpoint, sse, withResponse, type SseEventOf } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { boardUpdates } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { parseLastEventId, resumeFrom, resumeHeaders, streamError } from "../server/resume.ts";
import { sleep } from "../lib/delay.ts";

const update = v.object({
  message: v.string(),
  seq: v.number(),
  when: v.string(),
  zone: v.string(),
});

const status = v.object({ openTasks: v.number(), seq: v.number(), when: v.string() });

export default defineEndpoint(
  {
    auth: "public",
    input: {
      headers: resumeHeaders,
      query: v.object({ since: v.optional(v.coerce.number({ int: true, min: 0 })) }),
    },
    method: "GET",
    output: sse({ status, update }, { error: streamError }),
    path: "/api/board/events",
    responseHeaders: {
      "x-live-board-events": { description: "Marks the board event stream.", required: true },
    },
  },
  (input, ctx: Readonly<AppCtx>) => {
    async function* boardStream(): AsyncGenerator<
        SseEventOf<{ status: typeof status; update: typeof update }>
      > {
      let seq = resumeFrom(input.query.since, parseLastEventId(input.headers["last-event-id"]));
      let first = true;
      for (;;) {
        const entry = boardUpdates[
          Math.ceil(seq / 2) % boardUpdates.length
        ] as (typeof boardUpdates)[number];
        seq += 1;
        yield {
          data: { message: entry.message, seq, when: new Date().toISOString(), zone: entry.zone },
          event: "update",
          id: String(seq),
          ...(first ? { retry: 3000 } : {}),
        };
        first = false;
        await sleep(800);
        seq += 1;
        yield {
          data: {
            openTasks: ctx.zones.reduce((total, zone) => total + zone.openTasks, 0),
            seq,
            when: new Date().toISOString(),
          },
          event: "status",
          id: String(seq),
        };
        await sleep(800);
      }
    }
    return withResponse(boardStream(), {
      headers: { "x-live-board-events": "dogfooding" },
      setCookie: "live_board_events=connected; Path=/; SameSite=Lax",
    });
  },
);
