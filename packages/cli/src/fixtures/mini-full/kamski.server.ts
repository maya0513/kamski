import {
  defineEnv,
  defineServer,
  envVar,
  type ResolvedEnv,
  type ServerPlatform,
} from "@kamski-js/frontend";

const appEnv = defineEnv({
  GREETING: envVar.string({ default: "hello from ctx" }),
});

export interface AppCtx {
  env: ResolvedEnv<typeof appEnv.shape>;
  greeting: string;
  token: string;
  users: Map<string, { id: string; name: string }>;
}

export function createCtx(
  platform: ServerPlatform<ResolvedEnv<typeof appEnv.shape>>,
): Omit<AppCtx, "env"> {
  return {
    greeting: platform.env.GREETING,
    token: "secret-token",
    users: new Map([["7", { id: "7", name: "Ada" }]]),
  };
}

export default defineServer<AppCtx, typeof appEnv.shape>({ createCtx, env: appEnv });
