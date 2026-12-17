import { createMemorySessionStore } from "@kamski-js/stores";
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { createSessionManager } from "./index.ts";
import { createSessionHelpers } from "../../../tools/test-helpers/session-helpers.ts";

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
} from "../../../tools/test-helpers/session-helpers.ts";
