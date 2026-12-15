import { defineEndpoint } from "../../../src/index.ts";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  { auth: "public", method: "GET", output: v.object({}), path: "/same" },
  async (): Promise<Record<string, never>> => ({}),
);
