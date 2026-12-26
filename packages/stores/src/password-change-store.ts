import type { StoreScope } from "@kamski-js/core";
import { isStoreScope } from "@kamski-js/core/internal";
import { assertMailOutboxNow } from "./mail-outbox-store.ts";

export interface ChangePasswordInput {
  expectedPasswordHash: string | null;
  now: number;
  passwordHash: string;
  userId: string;
}

export type ChangePasswordResult =
  | { epoch: number; kind: "changed"; userId: string }
  | { kind: "conflict" };

export interface PasswordChangeStore {
  readonly atomicity: "transactional";
  readonly scope: StoreScope;
  changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically(
    input: ChangePasswordInput,
  ): Promise<ChangePasswordResult>;
}

export function assertPasswordChangeStore(value: unknown): PasswordChangeStore {
  const store = value as Partial<PasswordChangeStore> | null;
  if (
    store === null ||
    typeof store !== "object" ||
    store.atomicity !== "transactional" ||
    !isStoreScope(store.scope) ||
    typeof store.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically !== "function"
  ) {
    throw new TypeError(
      'password change store must declare atomicity "transactional" and scope "process", "host", or "shared", and provide changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically; a store that cannot change the password, bump the credential epoch, and invalidate reset tokens atomically is not accepted',
    );
  }
  return store as PasswordChangeStore;
}

export function assertChangePasswordInput(input: ChangePasswordInput): void {
  if (typeof input.userId !== "string" || input.userId.length === 0) {
    throw new TypeError("password change userId must be a non-empty string");
  }
  if (typeof input.passwordHash !== "string" || input.passwordHash.length === 0) {
    throw new TypeError("password change passwordHash must be a non-empty string");
  }
  if (
    input.expectedPasswordHash !== null &&
    (typeof input.expectedPasswordHash !== "string" || input.expectedPasswordHash.length === 0)
  ) {
    throw new TypeError(
      "password change expectedPasswordHash must be a non-empty string, or null when no credential row exists yet",
    );
  }
  assertMailOutboxNow(input.now);
}
