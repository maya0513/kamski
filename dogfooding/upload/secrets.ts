import type { SecretSpec } from "./env-secrets.ts";

export const sessionSecretSpec: SecretSpec = {
  developmentDefault: "photodesk-development-session-secret",
  name: "SESSION_SECRET",
};
