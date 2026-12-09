import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({
      products: v.number(),
      specimens: v.number(),
      status: v.literal("ok"),
    }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({
    products: ctx.products.length,
    specimens: ctx.specimens.length,
    status: "ok" as const,
  }),
);
