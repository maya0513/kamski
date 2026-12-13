import { defineEndpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../notes.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ notes: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ notes: ctx.notes.length, status: "ok" as const }),
);
