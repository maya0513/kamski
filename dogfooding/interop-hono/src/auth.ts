import { json, defineRequirement } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "./notes.ts";

export const apiKeyRequirement = defineRequirement<string, AppCtx>(
  "api-key",
  (request, ctx) => {
    if (request.headers.get("x-api-key") !== ctx.apiKey) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    return { ok: true, value: "api-key" };
  },
  {
    openapi: {
      description: "Requires the API key header.",
      responses: { 401: v.object({ error: v.literal("unauthorized") }) },
      securityScheme: {
        name: "apiKey",
        scheme: { in: "header", name: "x-api-key", type: "apiKey" },
      },
    },
  },
);
