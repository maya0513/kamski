import type { SecretSpec } from "./env-secrets.ts";

export const sessionSecretSpec: SecretSpec = {
  developmentDefault: "maple-street-library-development-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
};
