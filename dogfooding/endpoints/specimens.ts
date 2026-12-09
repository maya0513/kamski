import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

const eraSchema = v.union([v.literal("Triassic"), v.literal("Jurassic"), v.literal("Cretaceous")]);

const dietSchema = v.union([v.literal("herbivore"), v.literal("carnivore"), v.literal("omnivore")]);

export const specimenOutput = v.object({
  accent: v.string(),
  blurb: v.string(),
  diet: dietSchema,
  era: eraSchema,
  foundYear: v.number(),
  image: v.string(),
  latin: v.string(),
  lengthM: v.number(),
  name: v.string(),
  region: v.string(),
  slug: v.string(),
  weightKg: v.number(),
});

export default endpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        diet: v.optional(dietSchema),
        era: v.optional(v.array(eraSchema)),
        maxLength: v.optional(v.coerce.number()),
        q: v.optional(v.string()),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(specimenOutput), total: v.number() }),
    path: "/api/specimens",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const { diet, era, maxLength, q } = input.query;
    const items = ctx.specimens.filter((specimen) => {
      if (era !== undefined && !era.includes(specimen.era)) {
        return false;
      }
      if (diet !== undefined && specimen.diet !== diet) {
        return false;
      }
      if (maxLength !== undefined && specimen.lengthM > maxLength) {
        return false;
      }
      if (q !== undefined && !specimen.name.toLowerCase().includes(q.toLowerCase())) {
        return false;
      }
      return true;
    });
    return { items, total: items.length };
  },
);
