import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "photodesk-development-session-secret",
  name: "SESSION_SECRET",
});
