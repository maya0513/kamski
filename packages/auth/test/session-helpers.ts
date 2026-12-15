import { createMemorySessionStore } from "@kamski-js/stores";
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { createSessionManager } from "../src/index.ts";
import { createSessionHelpers } from "../../../test/session-helpers.ts";

export const { gatedStore, logoutEndpoint, manager } = createSessionHelpers({
  createMemorySessionStore,
  createSessionManager,
  defineEndpoint,
  okOutput: v.object({ ok: v.boolean() }),
});
export {
  cookiePair,
  postLogout,
  requestWithCookie,
  type GatedStore,
  type SessionData,
} from "../../../test/session-helpers.ts";
