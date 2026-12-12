import { endpoint, json, requirement, v } from "@kamski-js/backend";
import { filterHikes, slugify, type AppCtx, type Hike } from "./hikes.ts";

const difficultySchema = v.union([v.literal("easy"), v.literal("moderate"), v.literal("steep")]);

const hikeOutput = v.object({
  difficulty: difficultySchema,
  km: v.number(),
  name: v.string(),
  slug: v.string(),
});

const apiKeyRequirement = requirement<string, AppCtx>("api-key", (request, appCtx) => {
  if (request.headers.get("x-api-key") !== appCtx.apiKey) {
    return { ok: false, response: json(401, { error: "unauthorized" }) };
  }
  return { ok: true, value: "api-key" };
});

export const listHikes = endpoint(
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

export const hikeDetail = endpoint(
  {
    auth: "public",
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

export const createHike = endpoint(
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
    path: "/api/hikes",
  },
  (input, appCtx: AppCtx) => {
    const hike: Hike = { ...input.body, slug: slugify(input.body.name) };
    appCtx.hikes.push(hike);
    return json(201, hike);
  },
);

export const health = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hikes: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, appCtx: Readonly<AppCtx>) => ({ hikes: appCtx.hikes.length, status: "ok" as const }),
);

export const endpoints = [listHikes, hikeDetail, createHike, health];
