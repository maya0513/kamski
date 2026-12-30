import { bindDeferred, kvBinding } from "@kamski-js/backend";
import type { OAuthState, PasskeyChallenge } from "@kamski-js/auth";
import { defineDeferredAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import { createKvAuthStateStore } from "@kamski-js/stores/kv";

const deferredOAuthState = defineDeferredAuthStateStore<OAuthState>(
  (env) =>
    createKvAuthStateStore<OAuthState>(kvBinding(env, "AUTH_STATE"), {
      prefix: "oauth-state:",
    }),
  { scope: "shared" },
);

const deferredPasskeyChallenge = defineDeferredAuthStateStore<PasskeyChallenge>(
  (env) =>
    createKvAuthStateStore<PasskeyChallenge>(kvBinding(env, "AUTH_STATE"), {
      prefix: "passkey-challenge:",
    }),
  { scope: "shared" },
);

export const oauthStateStore: AuthStateStore<OAuthState> = deferredOAuthState.store;

export const passkeyChallengeStore: AuthStateStore<PasskeyChallenge> =
  deferredPasskeyChallenge.store;

export function bindAuthStateEnv(env: unknown, options?: { production?: boolean }): void {
  bindDeferred(env, [deferredOAuthState, deferredPasskeyChallenge], options);
}
