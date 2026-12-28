export {
  defineLoginEndpoint,
  defineLogoutEndpoint,
  defineRoleRequirement,
  type LoginEndpointOptions,
  type LoginRateLimitKey,
  type LogoutEndpointOptions,
  type RoleRequirementOptions,
} from "./auth-endpoints.ts";
export {
  defineDeferredSessionManager,
  defineDeferredSessionStore,
  type DeferredSessionManager,
  type DeferredSessionManagerOptions,
  type DeferredSessionStore,
} from "./deferred-session.ts";
export {
  defineOAuthEndpoints,
  type OAuthCallbackInputSpec,
  type OAuthEndpointsOptions,
  type OAuthExchangeArgs,
  type OAuthProvider,
  type OAuthState,
} from "./oauth-endpoints.ts";
export {
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
  type PasskeyAssertionResponse,
  type PasskeyCredential,
  type PasskeyPolicy,
  type PasskeyRegistrationResponse,
} from "./passkey.ts";
export { definePasskeyEndpoints } from "./passkey-endpoints.ts";
export type {
  PasskeyAuthenticateOptionsInputSpec,
  PasskeyAuthenticateVerifyInputSpec,
  PasskeyChallenge,
  PasskeyEndpoints,
  PasskeyRegisterVerifyInputSpec,
} from "./passkey-endpoint-declarations.ts";
export type {
  PasskeyEndpointsOptions,
  PasskeyEndpointsPolicy,
  PasskeyUser,
} from "./passkey-endpoints.ts";
export {
  definePasswordChangeEndpoint,
  type PasswordChangeEndpointOptions,
  type PasswordChangeRateLimitKey,
} from "./password-change-endpoints.ts";
export {
  definePasswordHasher,
  WORKERS_PBKDF2_MAX_ITERATIONS,
  type PasswordHasher,
  type PasswordHasherOptions,
} from "./password-hasher.ts";
export {
  definePasswordResetConfirmEndpoint,
  definePasswordResetRequestEndpoint,
  type PasswordResetConfirmEndpointOptions,
  type PasswordResetConfirmRateLimitKey,
  type PasswordResetRequestEndpointOptions,
  type PasswordResetRequestRateLimitKey,
} from "./password-reset-endpoints.ts";
export type { PasswordPolicy } from "./rate-limit-options.ts";
export type { SessionContext } from "./session-requirements.ts";
export {
  createSessionManager,
  type CreatedSession,
  type Session,
  type SessionCookies,
  type SessionGuard,
  type SessionManager,
  type SessionManagerOptions,
} from "./session.ts";
export type { ResolvedSlidingExpiration, SlidingExpirationOptions } from "./session-sliding.ts";
export type { SessionVersionOptions } from "./session-version.ts";
