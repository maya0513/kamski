import { defineDeferredEnv, defineEnv, envVar } from "@kamski-js/backend";
import { sessionSecretSpec, storeEncryptionSecretSpec } from "./secrets.ts";

export const appEnvDeclaration = defineEnv({
  APP_ENV: envVar.enum(["development", "production"], { default: "development" }),
  LOG_LEVEL: envVar.enum(["debug", "info", "warn", "error"], { default: "info" }),
  ORIGIN: envVar.url({ developmentDefault: "http://localhost:5173" }),
  SESSION_SECRET: envVar.secret(sessionSecretSpec),
  STORE_ENCRYPTION_SECRET: envVar.secret(storeEncryptionSecretSpec),
});

const deferredEnv = defineDeferredEnv(appEnvDeclaration);

export type AppEnv = ReturnType<typeof deferredEnv.get>;

export function bindAppEnv(env: unknown): void {
  if (env !== undefined) {
    deferredEnv.bind(env);
  }
}

export function appEnv(): AppEnv {
  return deferredEnv.get();
}
