import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ greeting: v.string(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: AppCtx) => ({ greeting: ctx.greeting, status: "ok" as const }),
);
