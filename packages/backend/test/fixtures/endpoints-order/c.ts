import { endpoint, v } from "../../../src/index.ts";

export default endpoint(
  { method: "GET", path: "/c", output: v.object({}), auth: "public" },
  async () => ({}),
);
