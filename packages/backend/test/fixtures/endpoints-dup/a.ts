import { endpoint, v } from "../../../src/index.ts";

export default endpoint(
  { auth: "public", method: "GET", output: v.object({}), path: "/same" },
  async (): Promise<Record<string, never>> => ({}),
);
