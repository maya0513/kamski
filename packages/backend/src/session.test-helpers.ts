import { createMemorySessionStore } from "@kamski-js/stores";
import {
  createSessionManager,
  type SessionManager,
  type SessionManagerOptions,
} from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
import { defineEndpoint } from "./index.ts";
import {
  createSessionHelpers,
  type SessionData,
} from "../../../scripts/test-helpers/session-helpers.ts";

const helpers = createSessionHelpers({
  createMemorySessionStore,
  createSessionManager,
  defineEndpoint,
  okOutput: v.object({ ok: v.boolean() }),
});

export const manager: (
  overrides?: Partial<SessionManagerOptions<SessionData>>,
) => SessionManager<SessionData> = helpers.manager;

export const logoutEndpoint: (
  sessions: SessionManager<SessionData>,
  handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
) => ReturnType<typeof defineEndpoint> = helpers.logoutEndpoint;

export {
  cookiePair,
  postLogout,
  requestWithCookie,
  type SessionData,
} from "../../../scripts/test-helpers/session-helpers.ts";
