import { defineEndpoint } from "../../../../src/index.ts";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  { auth: "public", method: "GET", output: v.object({ depth: v.literal("deep") }), path: "/deep" },
  async (): Promise<{ depth: "deep" }> => ({ depth: "deep" }),
);
