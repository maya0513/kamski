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
import { sessionSecretSpec } from "./secrets.ts";

export const appEnv = defineEnv({
  NODE_ENV: envVar.string({ optional: true }),
  DEMO_EDITOR_PASSWORD: envVar.string({ optional: true }),
  DEMO_MEMBER_PASSWORD: envVar.string({ optional: true }),
  SESSION_SECRET: envVar.secret(sessionSecretSpec),
});

export const appBindings = defineBindings({
  DB: binding.d1(),
  PHOTOS: binding.r2(),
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
