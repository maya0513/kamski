import { defineServer, type ServerPlatform } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/auth";
import { zones, type Zone } from "./server/data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

export interface AppCtx {
  env: AppEnv;
  sessions: SessionManager<SessionData>;
  zones: Zone[];
}

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<AppCtx, "env"> {
  bindSessionEnv(platformSource(platform), { production: platform.production });
  return {
    sessions,
    zones: zones.map((zone) => ({ ...zone })),
  };
}

export default defineServer<AppCtx, typeof appEnv.shape>({ createCtx, env: appEnv });
