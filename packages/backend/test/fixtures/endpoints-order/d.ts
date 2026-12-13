import { defineEndpoint, v } from "../../../src/index.ts";

export default defineEndpoint(
  {
    method: "GET",
    path: "/a/[x]/c",
    input: { params: v.object({ x: v.string() }) },
    output: v.object({}),
    auth: "public",
  },
  async () => ({}),
);
