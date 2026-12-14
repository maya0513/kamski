import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "admin-console-development-session-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
});
