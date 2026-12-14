import { defineEndpoint, v } from "@kamski-js/backend";
import { type AppCtx } from "../hikes.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hikes: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, appCtx: Readonly<AppCtx>) => ({ hikes: appCtx.hikes.length, status: "ok" as const }),
);

