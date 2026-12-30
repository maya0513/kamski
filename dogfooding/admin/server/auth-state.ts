import type { OAuthState, PasskeyChallenge } from "@kamski-js/auth";
import { createMemoryAuthStateStore, type AuthStateStore } from "@kamski-js/stores";

export const oauthStateStore: AuthStateStore<OAuthState> = createMemoryAuthStateStore<OAuthState>();

export const passkeyChallengeStore: AuthStateStore<PasskeyChallenge> =
  createMemoryAuthStateStore<PasskeyChallenge>();

export function bindAuthStateEnv(_env: unknown, _options?: { production?: boolean }): void {}
