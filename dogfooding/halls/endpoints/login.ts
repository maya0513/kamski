import { defineLoginEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { verifyUserPassword } from "../server/passwords.ts";
import { sessions } from "../server/sessions.ts";

export default defineLoginEndpoint({
  authenticate: async ({ email, password }, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => entry.email === email);
    const verified = await verifyUserPassword(user?.passwordHash, password);
    return user !== undefined && verified ? user : null;
  },
  output: v.object({ name: v.string() }),
  present: (user) => ({ name: user.name }),
  session: (user) => ({ name: user.name, userId: user.id }),
  sessions,
});
