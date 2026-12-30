import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { release } from "../server/gate.ts";

export default defineEndpoint(
  {
    auth: "public",
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.boolean() }),
    path: "/api/release",
  },
  () => {
    release();
    return { ok: true };
  },
);
