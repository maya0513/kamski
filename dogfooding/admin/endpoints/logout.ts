import { defineLogoutEndpoint } from "@kamski-js/backend";
import { recordAudit } from "../audit.server.ts";
import { csrfRequirement, sessionRequirement } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineLogoutEndpoint({
  csrfRequirement,
  onLogout: (session, ctx: Readonly<AppCtx>) => {
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "logout",
      session.data.userId,
      session.data.name,
    );
  },
  sessionRequirement,
});
