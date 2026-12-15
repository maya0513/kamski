import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { difficultySchema, hikeOutput } from "../endpoint-shared.ts";
import { filterHikes, type AppCtx } from "../hikes.ts";

export default defineEndpoint(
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
