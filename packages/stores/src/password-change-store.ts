import type { StoreScope } from "@kamski-js/core";
import { assertMailOutboxTime } from "./mail-outbox-store.ts";
import { assertStoreShape } from "./session-store.ts";

export type { PasswordResetCredentialTable } from "./password-reset-store.ts";

export interface PasswordChangeInput {
  expectedPasswordHash: string | null;
  now: number;
  passwordHash: string;
  userId: string;
}

export type PasswordChangeResult =
  | { kind: "conflict" }
  | { epoch: number; kind: "changed"; userId: string };

export interface PasswordChangeStore {
  readonly atomicity: "transactional";
  readonly scope: StoreScope;
  changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically(
    input: PasswordChangeInput,
  ): Promise<PasswordChangeResult>;
}

const MESSAGE =
  'password change store must declare atomicity "transactional" and scope "process", "host", or "shared": a store that cannot change the password, bump the credential epoch, and invalidate reset tokens atomically is not accepted';

export function assertPasswordChangeStore(value: unknown): PasswordChangeStore {
  assertStoreShape(value, MESSAGE, [
    "changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically",
  ]);
  if ((value as Record<string, unknown>).atomicity !== "transactional") {
    throw new Error(MESSAGE);
  }
  return value as PasswordChangeStore;
}

export function assertPasswordChangeInput(input: PasswordChangeInput): PasswordChangeInput {
  if (typeof input.userId !== "string" || input.userId.length === 0) {
    throw new Error("password change userId must be a non-empty string");
  }
  if (typeof input.passwordHash !== "string" || input.passwordHash.length === 0) {
    throw new Error("password change passwordHash must be a non-empty string");
  }
  if (
    input.expectedPasswordHash !== null &&
    (typeof input.expectedPasswordHash !== "string" || input.expectedPasswordHash.length === 0)
  ) {
    throw new Error(
      "password change expectedPasswordHash must be a non-empty string, or null when no credential row exists yet",
    );
  }
  assertMailOutboxTime(input.now);
  return input;
}
