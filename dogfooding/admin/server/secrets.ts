import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "admin-console-development-session-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
});

export const storeEncryptionSecretSpec = defineSecret({
  developmentDefault: "admin-console-development-store-encryption-secret",
  name: "STORE_ENCRYPTION_SECRET",
  previousName: "STORE_ENCRYPTION_SECRET_PREVIOUS",
});
