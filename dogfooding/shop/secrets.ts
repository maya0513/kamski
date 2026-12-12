import type { SecretSpec } from "./env-secrets.ts";

export const sessionSecretSpec: SecretSpec = {
  developmentDefault: "corner-shop-development-session-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
};
