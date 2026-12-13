import { defineEndpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export const hallOutput = v.object({
  capacity: v.number(),
  equipment: v.array(v.string()),
  id: v.string(),
  name: v.string(),
});

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ halls: v.array(hallOutput) }),
    path: "/api/halls",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ halls: ctx.halls }),
);
