import { defineEndpoint, v } from "../../../src/index.ts";

export default defineEndpoint(
  {
    method: "GET",
    path: "/mixed",
    output: v.object({ ok: v.boolean() }),
    auth: "public",
  },
  async () => ({ ok: true }),
);
