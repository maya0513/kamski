import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "community-halls-development-session-secret",
  name: "SESSION_SECRET",
});
