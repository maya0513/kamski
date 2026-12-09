import { endpoint, v } from "../../../../src/index.ts";

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);
