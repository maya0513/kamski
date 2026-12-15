import { defineEndpoint, sse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { channelMessages } from "../server/data.ts";
import { parseLastEventId, resumeFrom, resumeHeaders, streamError } from "../server/resume.ts";

const message = v.object({
  channel: v.string(),
  level: v.union([v.literal("alert"), v.literal("info")]),
  seq: v.number(),
  text: v.string(),
});

const heartbeat = v.object({ channel: v.string(), seq: v.number(), text: v.string() });

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default defineEndpoint(
  {
    auth: "public",
    input: {
      headers: resumeHeaders,
      params: v.object({
        channel: v.union([
          v.literal("gate"),
          v.literal("legacy"),
          v.literal("safety"),
          v.literal("weather"),
        ]),
      }),
      query: v.object({ since: v.optional(v.coerce.number({ int: true, min: 0 })) }),
    },
    method: "GET",
    output: sse({ heartbeat, message }, { error: streamError }),
    path: "/api/channels/[channel]/events",
  },
  async function* (input) {
    const channel = input.params.channel;
    const since = resumeFrom(input.query.since, parseLastEventId(input.headers["last-event-id"]));
    let seq = since;
    let first = true;
    for (const entry of channelMessages[channel]) {
      if (entry.seq <= since) {
        continue;
      }
      seq = entry.seq;
      yield {
        data: { channel, level: entry.level, seq: entry.seq, text: entry.text },
        event: "message",
        id: String(entry.seq),
        ...(first ? { retry: 2000 } : {}),
      };
      first = false;
      await sleep(120);
    }
    if (channel === "legacy" && since < 2) {
      throw new Error("the legacy channel dropped");
    }
    for (;;) {
      seq += 1;
      yield {
        data: { channel, seq, text: `${channel} channel is still listening` },
        event: "heartbeat",
        id: String(seq),
        ...(first ? { retry: 2000 } : {}),
      };
      first = false;
      await sleep(900);
    }
  },
);
