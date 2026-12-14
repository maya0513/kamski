import { defineEndpoint, raw } from "@kamski-js/backend";
import { boardUpdates } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";

export function boardSnapshot(ctx: Readonly<AppCtx>): string {
  const lines = ["Live Board snapshot", ""];
  for (const zone of ctx.zones) {
    lines.push(`${zone.name}: ${zone.openTasks} open tasks`);
  }
  lines.push("", "Latest updates:");
  for (const entry of boardUpdates) {
    lines.push(`- ${entry.message} (${entry.zone})`);
  }
  return `${lines.join("\n")}\n`;
}

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: raw("text/plain; charset=utf-8"),
    path: "/api/board/snapshot.txt",
    responseHeaders: {
      "content-disposition": { description: "Download file name.", required: true },
    },
  },
  (_input, ctx: Readonly<AppCtx>) =>
    new Response(boardSnapshot(ctx), {
      headers: {
        "content-disposition": 'attachment; filename="live-board-snapshot.txt"',
        "content-type": "text/plain; charset=utf-8",
      },
    }),
);
