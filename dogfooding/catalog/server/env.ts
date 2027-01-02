import {
  clientEnvValues,
  defineEnv,
  envVar,
  resolveEnv,
  type ResolvedEnv,
  type ServerPlatform,
} from "@kamski-js/frontend";

export const appEnv = defineEnv({
  FREE_SHIPPING_THRESHOLD_YEN: envVar.number({
    default: 10_000,
    expose: "client",
    int: true,
    min: 0,
  }),
  SUPPORT_URL: envVar.url({
    default: "https://catalog.example/support",
    expose: "client",
  }),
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
