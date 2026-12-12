import type { SecretSpec } from "./env-secrets.ts";

export const sessionSecretSpec: SecretSpec = {
  developmentDefault: "live-board-development-session-secret",
  name: "SESSION_SECRET",
};
