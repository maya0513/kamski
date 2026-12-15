import { defineEndpoint } from "../../../src/index.ts";
import { v } from "@kamski-js/validation";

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
