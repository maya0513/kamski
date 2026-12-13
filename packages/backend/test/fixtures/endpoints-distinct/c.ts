import { defineEndpoint, v } from "../../../src/index.ts";

export default defineEndpoint(
  { method: "GET", path: "/a/c", output: v.object({}), auth: "public" },
  async () => ({}),
);
