import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../notes.ts";
import { noteOutput } from "./notes.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      404: v.object({ error: v.literal("note_not_found") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: noteOutput,
    path: "/api/notes/[id]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const note = ctx.notes.find((entry) => entry.id === input.params.id);
    if (note === undefined) {
      return json(404, { error: "note_not_found" });
    }
    return note;
  },
);
