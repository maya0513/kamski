export { storeEncryption, type StoreEncryption } from "./store-encryption.ts";
export type { StoreScope } from "@kamski-js/core";
export {
  assertSessionStore,
  createMemorySessionStore,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "./session-store.ts";

export {
  createMemoryRateLimitStore,
  defineDeferredRateLimitStore,
  type DeferredRateLimitStore,
  type RateLimitDecision,
  type RateLimitRecordOptions,
  type RateLimitStore,
  type RateLimitWindowOptions,
} from "./rate-limit-store.ts";

export {
  createMemoryPageCacheStore,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
} from "./page-cache-store.ts";
export type { PageCacheStoreDeclaration } from "./page-cache-declaration.ts";

export {
  assertAuthStateStore,
  createMemoryAuthStateStore,
  defineDeferredAuthStateStore,
  type AuthStateStore,
  type DeferredAuthStateStore,
} from "./auth-state-store.ts";
export { createMemoryObjectStore } from "./object-store.ts";
export {
  assertMailOutboxStore,
  createMemoryMailOutboxStore,
  defineMailOutboxPolicy,
  mailOutboxRetryDelayMs,
  relayMailOutbox,
  type ClaimedMailOutboxEntry,
  type MailOutboxClaim,
  type MailOutboxAtomicity,
  type MailOutboxBodyRetention,
  type MailOutboxClaimOutcome,
  type MailOutboxEntry,
  type MailOutboxGuard,
  type MailOutboxInsertResult,
  type MailOutboxMessage,
  type MailOutboxPolicy,
  type MailOutboxRelayResult,
  type MailOutboxStatus,
  type MailOutboxStore,
  type MailSender,
} from "./mail-outbox-store.ts";
export {
  defineDeferredMailOutboxStore,
  type DeferredMailOutboxStore,
} from "./mail-outbox-store-deferred.ts";
export {
  assertPasswordResetStore,
  createPasswordResetToken,
  hashPasswordResetToken,
  type IssuePasswordResetInput,
  type PasswordCredentialTable,
  type PasswordResetCredentialTable,
  type PasswordResetStore,
  type RedeemPasswordResetInput,
  type RedeemPasswordResetResult,
} from "./password-reset-store.ts";
export {
  assertPasswordChangeStore,
  type ChangePasswordInput,
  type ChangePasswordResult,
  type PasswordChangeStore,
} from "./password-change-store.ts";
