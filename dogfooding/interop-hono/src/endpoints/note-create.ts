import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { apiKeyRequirement } from "../auth.ts";
import type { AppCtx, Note } from "../notes.ts";
import { noteOutput, tagSchema } from "./notes.ts";

export default defineEndpoint(
  {
    auth: { requires: [apiKeyRequirement] },
    input: {
      body: v.object({
        body: v.string({ minLength: 1 }),
        pinned: v.optional(v.boolean()),
        tag: tagSchema,
        title: v.string({ minLength: 1 }),
      }),
    },
    invalidates: [],
    method: "POST",
    output: noteOutput,
    status: 201,
    path: "/api/notes",
  },
  (input, ctx: AppCtx) => {
    const note: Note = {
      body: input.body.body,
      id: `note-${ctx.nextId}`,
      pinned: input.body.pinned ?? false,
      tag: input.body.tag,
      title: input.body.title,
    };
    ctx.notes.push(note);
    ctx.nextId += 1;
    return note;
  },
);
