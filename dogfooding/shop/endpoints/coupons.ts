import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({
      coupons: v.array(
        v.object({
          code: v.string(),
          minTotal: v.number(),
          percent: v.number(),
          remaining: v.number(),
        }),
      ),
    }),
    path: "/api/coupons",
  },
  async (_input, ctx: Readonly<AppCtx>) => ({ coupons: await ctx.db.listCoupons() }),
);
