import { defineEndpoint, json, defineRequirement, v } from "@kamski-js/backend";
import { filterHikes, slugify, type AppCtx, type Hike } from "./hikes.ts";

const difficultySchema = v.union([v.literal("easy"), v.literal("moderate"), v.literal("steep")]);

const hikeOutput = v.object({
  difficulty: difficultySchema,
  km: v.number(),
  name: v.string(),
  slug: v.string(),
});

const apiKeyRequirement = defineRequirement<string, AppCtx>(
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

export const listHikes = defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        difficulty: v.optional(difficultySchema),
        minKm: v.optional(v.coerce.number({ min: 0 })),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(hikeOutput), total: v.number() }),
    path: "/api/hikes",
  },
  (input, appCtx: Readonly<AppCtx>) => {
    const items = filterHikes(appCtx.hikes, input.query);
    return { items, total: items.length };
  },
);

export const hikeDetail = defineEndpoint(
  {
    auth: "public",
    errors: {
      404: v.object({ error: v.literal("hike_not_found") }),
    },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: hikeOutput,
    path: "/api/hikes/[slug]",
  },
  (input, appCtx: Readonly<AppCtx>) => {
    const hike = appCtx.hikes.find((entry) => entry.slug === input.params.slug);
    if (hike === undefined) {
      return json(404, { error: "hike_not_found" });
    }
    return hike;
  },
);

export const createHike = defineEndpoint(
  {
    auth: { requires: [apiKeyRequirement] },
    input: {
      body: v.object({
        difficulty: difficultySchema,
        km: v.number({ min: 0 }),
        name: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: hikeOutput,
    status: 201,
    path: "/api/hikes",
  },
  (input, appCtx: AppCtx) => {
    const hike: Hike = { ...input.body, slug: slugify(input.body.name) };
    appCtx.hikes.push(hike);
    return hike;
  },
);

export const health = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hikes: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, appCtx: Readonly<AppCtx>) => ({ hikes: appCtx.hikes.length, status: "ok" as const }),
);

export const endpoints = [listHikes, hikeDetail, createHike, health];
