import { defineEndpoint, v } from "../../../src/index.ts";

export default defineEndpoint(
  { auth: "public", method: "GET", output: v.object({}), path: "/same" },
  async (): Promise<Record<string, never>> => ({}),
);
