import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { hikeOutput } from "../endpoint-shared.ts";
import type { AppCtx } from "../hikes.ts";

export default defineEndpoint(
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
