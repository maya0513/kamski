import type { StoreScope } from "@kamski-js/core";
import {
  assertMailOutboxMessage,
  assertMailOutboxTime,
  type MailOutboxMessage,
} from "./mail-outbox-store.ts";
import { assertStoreShape } from "./session-store.ts";

export interface PasswordResetCredentialTable {
  epochColumn: string;
  initialEpoch: number;
  passwordHashColumn: string;
  table: string;
  userIdColumn: string;
}

export type PasswordCredentialTable = PasswordResetCredentialTable;

export interface IssuePasswordResetInput {
  expiresAt: number;
  mail: MailOutboxMessage;
  now: number;
  tokenHash: string;
  userId: string;
}

export interface RedeemPasswordResetInput {
  now: number;
  passwordHash: string;
  tokenHash: string;
}

export type RedeemPasswordResetResult =
  | { kind: "invalid" }
  | { epoch: number; kind: "redeemed"; userId: string };

export interface PasswordResetStore {
  readonly atomicity: "transactional";
  readonly scope: StoreScope;
  issueReplacingPreviousAndEnqueueingMailAtomically(input: IssuePasswordResetInput): Promise<void>;
  redeemClaimingTokenUpdatingPasswordAndEpochAtomically(
    input: RedeemPasswordResetInput,
  ): Promise<RedeemPasswordResetResult>;
}

export function assertPasswordResetCredentialTable(
  credentials: PasswordResetCredentialTable,
): PasswordResetCredentialTable {
  for (const field of ["epochColumn", "passwordHashColumn", "table", "userIdColumn"] as const) {
    const value = credentials[field];
    if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
      throw new Error(`password reset credential table ${field} must be a plain SQL identifier`);
    }
  }
  if (!Number.isInteger(credentials.initialEpoch) || credentials.initialEpoch < 0) {
    throw new Error("password reset credential table initialEpoch must be a non-negative integer");
  }
  return Object.freeze({ ...credentials });
}

export function assertPasswordResetStore(value: unknown): PasswordResetStore {
  assertStoreShape(
    value,
    'password reset store must declare atomicity "transactional" and scope "process", "host", or "shared": a store that cannot issue and redeem atomically is not accepted',
    [
      "issueReplacingPreviousAndEnqueueingMailAtomically",
      "redeemClaimingTokenUpdatingPasswordAndEpochAtomically",
    ],
  );
  if ((value as Record<string, unknown>).atomicity !== "transactional") {
    throw new Error(
      'password reset store must declare atomicity "transactional" and scope "process", "host", or "shared": a store that cannot issue and redeem atomically is not accepted',
    );
  }
  return value as PasswordResetStore;
}

function assertNonEmpty(field: string, value: unknown): void {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`password reset ${field} must be a non-empty string`);
  }
}

export function assertIssuePasswordResetInput(
  input: IssuePasswordResetInput,
): IssuePasswordResetInput {
  assertNonEmpty("userId", input.userId);
  assertNonEmpty("tokenHash", input.tokenHash);
  assertMailOutboxTime(input.now);
  if (!Number.isInteger(input.expiresAt) || input.expiresAt <= input.now) {
    throw new Error("password reset expiresAt must be an integer timestamp after now");
  }
  assertMailOutboxMessage(input.mail);
  return input;
}

export function assertRedeemPasswordResetInput(
  input: RedeemPasswordResetInput,
): RedeemPasswordResetInput {
  assertMailOutboxTime(input.now);
  assertNonEmpty("passwordHash", input.passwordHash);
  assertNonEmpty("tokenHash", input.tokenHash);
  return input;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function createPasswordResetToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashPasswordResetToken(token: string): Promise<string> {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("password reset token must be a non-empty string");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return base64Url(new Uint8Array(digest));
}
