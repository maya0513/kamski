import { endpoint, v } from "../../../src/index.ts";

export default endpoint(
  {
    method: "GET",
    path: "/a/[x]",
    input: { params: v.object({ x: v.string() }) },
    output: v.object({}),
    auth: "public",
  },
  async () => ({}),
);
