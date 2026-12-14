import { defineEndpoint, v } from "@kamski-js/backend";
import { session } from "../endpoint-shared.ts";
import { type AppCtx } from "../books.ts";

export default defineEndpoint(
  {
    auth: { requires: [session] },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/api/me",
  },
  (_input, _ctx: Readonly<AppCtx>, [sessionValue]) => ({ name: sessionValue.data.name }),
);
