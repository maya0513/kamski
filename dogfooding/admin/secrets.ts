import type { SecretSpec } from "./env-secrets.ts";

export const sessionSecretSpec: SecretSpec = {
  developmentDefault: "admin-console-development-session-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
};
