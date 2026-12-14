import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "live-board-development-session-secret",
  name: "SESSION_SECRET",
});
