import type { BackendCtx } from "../../../../../../scripts/test-helpers/memory-ctx.ts";
import { defineEndpoint } from "../../../index.ts";
import { v } from "@kamski-js/validation";

const body = v.object({
  age: v.number({ int: true, min: 0 }),
  name: v.string({ minLength: 1 }),
});
const output = v.object({
  age: v.number(),
  id: v.string(),
  name: v.string(),
});

export default defineEndpoint(
  { auth: "public", input: { body }, method: "POST", invalidates: [], output, path: "/users" },
  async (input, ctx: BackendCtx): Promise<{ age: number; id: string; name: string }> => {
    const user = await ctx.db.users.create(input.body);
    return { age: user.age, id: user.id, name: user.name };
  },
);
