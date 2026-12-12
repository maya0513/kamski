import type { SessionManager } from "@kamski-js/backend";
import type { CspNonce } from "@kamski-js/frontend";
import { zones, type Zone } from "./data.ts";
import { nonceFor } from "./lib/csp.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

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

export const cspNonce: CspNonce = (request) => nonceFor(request);
