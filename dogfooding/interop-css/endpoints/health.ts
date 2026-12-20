import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ approaches: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ approaches: ctx.approaches.length, status: "ok" as const }),
);
