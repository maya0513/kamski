import { kvBinding } from "@kamski-js/backend";
import type { OAuthState, PasskeyChallenge } from "@kamski-js/auth";
import {
  createMemoryAuthStateStore,
  defineDeferredAuthStateStore,
  type AuthStateStore,
} from "@kamski-js/stores";
import { createKvAuthStateStore } from "@kamski-js/stores/kv";

const deferredOAuthState = defineDeferredAuthStateStore<OAuthState>((env) =>
  env === undefined
    ? createMemoryAuthStateStore<OAuthState>()
    : createKvAuthStateStore<OAuthState>(kvBinding(env, "AUTH_STATE"), {
        prefix: "oauth-state:",
      }),
);

const deferredPasskeyChallenge = defineDeferredAuthStateStore<PasskeyChallenge>((env) =>
  env === undefined
    ? createMemoryAuthStateStore<PasskeyChallenge>()
    : createKvAuthStateStore<PasskeyChallenge>(kvBinding(env, "AUTH_STATE"), {
        prefix: "passkey-challenge:",
      }),
);

export const oauthStateStore: AuthStateStore<OAuthState> = deferredOAuthState.store;
export const passkeyChallengeStore: AuthStateStore<PasskeyChallenge> =
  deferredPasskeyChallenge.store;

export function bindAuthStateEnv(env: unknown): void {
  deferredOAuthState.bind(env);
  deferredPasskeyChallenge.bind(env);
}
