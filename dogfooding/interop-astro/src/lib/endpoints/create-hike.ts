import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { apiKeyRequirement, difficultySchema, hikeOutput } from "../endpoint-shared.ts";
import { slugify, type AppCtx, type Hike } from "../hikes.ts";

export default defineEndpoint(
  {
    auth: { requires: [apiKeyRequirement] },
    input: {
      body: v.object({
        difficulty: difficultySchema,
        km: v.number({ min: 0 }),
        name: v.string({ minLength: 1 }),
      }),
    },
    invalidates: [],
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
