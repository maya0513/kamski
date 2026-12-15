import { defineEndpoint } from "../../../src/index.ts";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    method: "GET",
    path: "/mixed",
    output: v.object({ ok: v.boolean() }),
    auth: "public",
  },
  async () => ({ ok: true }),
);
