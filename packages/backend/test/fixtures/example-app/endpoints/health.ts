import { defineEndpoint } from "../../../../src/index.ts";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);
