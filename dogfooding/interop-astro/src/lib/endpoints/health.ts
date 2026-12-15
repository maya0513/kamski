import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../hikes.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hikes: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, appCtx: Readonly<AppCtx>) => ({ hikes: appCtx.hikes.length, status: "ok" as const }),
);

