import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { zones, type Zone } from "./server/data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

export interface AppCtx {
  sessions: SessionManager<SessionData>;
  zones: Zone[];
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    sessions,
    zones: zones.map((zone) => ({ ...zone })),
  };
}

export default defineServer<AppCtx>({ createCtx });
