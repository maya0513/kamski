import { endpoint, v } from "../../../../src/index.ts";

export default endpoint(
  { auth: "public", method: "GET", output: v.object({ depth: v.literal("deep") }), path: "/deep" },
  async (): Promise<{ depth: "deep" }> => ({ depth: "deep" }),
);
