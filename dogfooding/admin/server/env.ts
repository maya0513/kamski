import {
  binding,
  clientEnvValues,
  defineBindings,
  defineEnv,
  envVar,
  resolveBindings,
  resolveEnv,
  type ResolvedBindings,
  type ResolvedEnv,
  type ServerPlatform,
} from "@kamski-js/frontend";
import { sessionSecretSpec, storeEncryptionSecretSpec } from "./secrets.ts";

export const appEnv = defineEnv({
  ADMIN_EMAIL: envVar.string({ optional: true }),
  APP_ENV: envVar.enum(["development", "production"], {
    default: "development",
    expose: "client",
  }),
  DEMO_ADMIN_PASSWORD: envVar.string({ optional: true }),
  DEMO_MEMBER_PASSWORD: envVar.string({ optional: true }),
  DEMO_VIEWER_PASSWORD: envVar.string({ optional: true }),
  NODE_ENV: envVar.string({ optional: true }),
  LOG_LEVEL: envVar.enum(["debug", "info", "warn", "error"], { default: "info" }),
  OAUTH_AUTHORIZATION_URL: envVar.url({ optional: true }),
  OAUTH_CLIENT_ID: envVar.string({ optional: true }),
  OAUTH_CLIENT_SECRET: envVar.string({ optional: true }),
  OAUTH_TOKEN_URL: envVar.url({ optional: true }),
  OAUTH_USERINFO_URL: envVar.url({ optional: true }),
  PASSKEY_RP_ID: envVar.string({ optional: true }),
  SESSION_SECRET: envVar.secret(sessionSecretSpec),
  SESSION_SECRET_PREVIOUS: envVar.string({ optional: true }),
  STORE_ENCRYPTION_SECRET: envVar.secret(storeEncryptionSecretSpec),
  STORE_ENCRYPTION_SECRET_PREVIOUS: envVar.string({ optional: true }),
});

export const appBindings = defineBindings({
  AUTH_STATE: binding.kv(),
  DB: binding.d1(),
});

export type AppEnv = ResolvedEnv<typeof appEnv.shape>;
export type AppBindings = ResolvedBindings<typeof appBindings.shape>;

export function testPlatform(
  env: Record<string, string | undefined> = {},
  options: {
    bindings?: Record<string, unknown> | undefined;
    production?: boolean | undefined;
    site?: string | undefined;
  } = {},
): ServerPlatform<AppEnv, AppBindings> {
  const resolvedEnv = resolveEnv(appEnv, { NODE_ENV: "test", ...env }, {
    production: options.production ?? false,
  });
  return {
    bindings: resolveBindings(appBindings, options.bindings ?? {}, {
      required: options.bindings !== undefined,
    }),
    clientEnv: { ...clientEnvValues(appEnv, resolvedEnv) },
    env: resolvedEnv,
    production: options.production ?? false,
    runtime: "test",
    site: options.site,
  };
}

export function platformSource(
  platform: ServerPlatform<AppEnv, AppBindings>,
): Record<string, unknown> {
  return { ...platform.env, ...platform.bindings };
}
