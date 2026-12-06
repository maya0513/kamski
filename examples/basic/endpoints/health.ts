import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

/** 公開エンドポイント。ctx（kamski.server.ts の createCtx）が届く例。 */
export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ site: v.string(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: AppCtx) => ({ site: ctx.siteName, status: "ok" as const }),
);
