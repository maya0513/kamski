import type { BackendCtx } from "../../../../../../scripts/test-helpers/memory-ctx.ts";
import { defineEndpoint, json } from "../../../index.ts";
import { v } from "@kamski-js/validation";
import { demoUser } from "../demo-auth.ts";

const params = v.object({ id: v.string({ minLength: 1 }) });
const output = v.object({
  age: v.number(),
  id: v.string(),
  name: v.string(),
  requestedBy: v.string(),
});

export default defineEndpoint(
  { auth: { requires: [demoUser] }, errors: { 404: v.object({ error: v.literal("user_not_found") }) }, input: { params }, method: "GET", output, path: "/users/[id]" },
  async (input, ctx: BackendCtx, [user]) => {
    const found = await ctx.db.users.get(input.params.id);
    if (found === undefined) {
      return json(404, { error: "user_not_found" });
    }
    return { age: found.age, id: found.id, name: found.name, requestedBy: user.name };
  },
);
