import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { type AppCtx, filterNotes } from "../notes.ts";

export const tagSchema = v.union([v.literal("field"), v.literal("garden"), v.literal("weather")]);

export const noteOutput = v.object({
  body: v.string(),
  id: v.string(),
  pinned: v.boolean(),
  tag: tagSchema,
  title: v.string(),
});

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        pinned: v.optional(v.coerce.boolean()),
        q: v.optional(v.string()),
        tag: v.optional(tagSchema),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(noteOutput), total: v.number() }),
    path: "/api/notes",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const items = filterNotes(ctx.notes, input.query);
    return { items, total: items.length };
  },
);
