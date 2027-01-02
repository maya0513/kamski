import {
  clientEnvValues,
  defineEnv,
  envVar,
  resolveEnv,
  type ResolvedEnv,
  type ServerPlatform,
} from "@kamski-js/frontend";
import { sessionSecretSpec } from "./secrets.ts";

export const appEnv = defineEnv({
  BOARD_MAX_EVENTS: envVar.number({
    default: 5,
    expose: "client",
    int: true,
    max: 20,
    min: 1,
  }),
  BOARD_SHOW_RECONNECT: envVar.boolean({ default: true, expose: "client" }),
  SESSION_SECRET: envVar.secret(sessionSecretSpec),
});

export type AppEnv = ResolvedEnv<typeof appEnv.shape>;
export type AppBindings = Record<never, never>;

export function testPlatform(
  env: Record<string, string | undefined> = {},
  options: { production?: boolean | undefined; site?: string | undefined } = {},
): ServerPlatform<AppEnv, AppBindings> {
  const resolvedEnv = resolveEnv(appEnv, env, { production: options.production ?? false });
  return {
    bindings: {},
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
  return { ...platform.env };
}
