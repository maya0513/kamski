import { definePasswordResetConfirmEndpoint } from "@kamski-js/auth";
import type { AppCtx } from "../kamski.server.ts";
import { passwordPolicy } from "../server/account-policy.ts";
import { passwordHasher } from "../server/passwords.ts";

export default definePasswordResetConfirmEndpoint<AppCtx>({
  hashPassword: (password) => passwordHasher.hash(password),
  passwordPolicy,
  rateLimits: [
    {
      key: "ip",
      limit: 10,
      onMissingIp: "reject",
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  store: (ctx) => ctx.passwordReset,
});
