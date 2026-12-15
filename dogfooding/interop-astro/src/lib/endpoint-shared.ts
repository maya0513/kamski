import { json, defineRequirement } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "./hikes.ts";

export const difficultySchema = v.union([v.literal("easy"), v.literal("moderate"), v.literal("steep")]);

export const hikeOutput = v.object({
  difficulty: difficultySchema,
  km: v.number(),
  name: v.string(),
  slug: v.string(),
});

export const apiKeyRequirement = defineRequirement<string, AppCtx>(
  "api-key",
  (request, appCtx) => {
    if (request.headers.get("x-api-key") !== appCtx.apiKey) {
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

