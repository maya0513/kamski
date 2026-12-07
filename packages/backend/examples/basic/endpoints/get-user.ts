import type { BackendCtx } from "../../../src/memory-ctx.ts";
import { endpoint, json, v } from "../../../src/index.ts";
import { demoUser } from "../demo-auth.ts";

const params = v.object({ id: v.string({ minLength: 1 }) });
const output = v.object({
  age: v.number(),
  id: v.string(),
  name: v.string(),
  requestedBy: v.string(),
});

export default endpoint(
  { auth: { requires: [demoUser] }, input: { params }, method: "GET", output, path: "/users/[id]" },
  async (input, ctx: BackendCtx, [user]) => {
    const found = await ctx.db.users.get(input.params.id);
    if (found === undefined) {
      // 業務エラーは、ハンドラが Response を直接返して表す。
      return json(404, { error: "user_not_found" });
    }
    return { age: found.age, id: found.id, name: found.name, requestedBy: user.name };
  },
);
