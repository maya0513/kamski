import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({
      records: v.number(),
      status: v.literal("ok"),
      users: v.number(),
    }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({
    records: ctx.records.length,
    status: "ok" as const,
    users: ctx.users.length,
  }),
);
