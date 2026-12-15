import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({
      products: v.number(),
      status: v.literal("ok"),
    }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({
    products: ctx.products.length,
    status: "ok" as const,
  }),
);
