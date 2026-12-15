import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager } from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
import { defineEndpoint } from "../src/index.ts";
import { createSessionHelpers } from "../../../test/session-helpers.ts";

export const { logoutEndpoint, manager } = createSessionHelpers({
  createMemorySessionStore,
  createSessionManager,
  defineEndpoint,
  okOutput: v.object({ ok: v.boolean() }),
});
export {
  cookiePair,
  postLogout,
  requestWithCookie,
  type SessionData,
} from "../../../test/session-helpers.ts";
