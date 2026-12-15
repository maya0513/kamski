import { defineEndpoint } from "../../../src/index.ts";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  { method: "GET", path: "/a/b/c", output: v.object({}), auth: "public" },
  async () => ({}),
);
