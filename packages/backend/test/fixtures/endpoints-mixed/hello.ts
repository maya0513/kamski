import { endpoint, v } from "../../../src/index.ts";

export default endpoint(
  {
    method: "GET",
    path: "/mixed",
    output: v.object({ ok: v.boolean() }),
    auth: "public",
  },
  async () => ({ ok: true }),
);
