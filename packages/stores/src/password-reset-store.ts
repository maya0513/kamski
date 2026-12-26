import type { StoreScope } from "@kamski-js/core";
import { isStoreScope } from "@kamski-js/core/internal";
import {
  assertMailOutboxMessage,
  assertMailOutboxNow,
  type MailOutboxMessage,
} from "./mail-outbox-store.ts";

const encoder = new TextEncoder();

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
  | { epoch: number; kind: "redeemed"; userId: string }
  | { kind: "invalid" };

export interface PasswordResetStore {
  readonly atomicity: "transactional";
  readonly scope: StoreScope;
  issueReplacingPreviousAndEnqueueingMailAtomically(input: IssuePasswordResetInput): Promise<void>;
  redeemClaimingTokenUpdatingPasswordAndEpochAtomically(
    input: RedeemPasswordResetInput,
  ): Promise<RedeemPasswordResetResult>;
}

export type PasswordCredentialTable = PasswordResetCredentialTable;

export interface PasswordResetCredentialTable {
  epochColumn: string;
  initialEpoch: number;
  passwordHashColumn: string;
  table: string;
  userIdColumn: string;
}

const STORE_METHODS = [
  "issueReplacingPreviousAndEnqueueingMailAtomically",
  "redeemClaimingTokenUpdatingPasswordAndEpochAtomically",
] as const;

export function assertPasswordResetStore(value: unknown): PasswordResetStore {
  const store = value as Partial<PasswordResetStore> | null;
  if (
    store === null ||
    typeof store !== "object" ||
    store.atomicity !== "transactional" ||
    !isStoreScope(store.scope) ||
    STORE_METHODS.some((method) => typeof store[method] !== "function")
  ) {
    throw new TypeError(
      'password reset store must declare atomicity "transactional" and scope "process", "host", or "shared", and provide issueReplacingPreviousAndEnqueueingMailAtomically and redeemClaimingTokenUpdatingPasswordAndEpochAtomically; a store that cannot issue and redeem atomically is not accepted',
    );
  }
  return store as PasswordResetStore;
}

function assertNonEmpty(field: string, value: string): void {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`password reset ${field} must be a non-empty string`);
  }
}

export function assertIssuePasswordResetInput(input: IssuePasswordResetInput): void {
  assertNonEmpty("userId", input.userId);
  assertNonEmpty("tokenHash", input.tokenHash);
  assertMailOutboxNow(input.now);
  assertMailOutboxMessage(input.mail);
  if (!Number.isInteger(input.expiresAt) || input.expiresAt <= input.now) {
    throw new TypeError("password reset expiresAt must be an integer after now");
  }
}

export function assertRedeemPasswordResetInput(input: RedeemPasswordResetInput): void {
  assertNonEmpty("tokenHash", input.tokenHash);
  assertNonEmpty("passwordHash", input.passwordHash);
  assertMailOutboxNow(input.now);
}

export function assertPasswordResetCredentialTable(
  credentials: PasswordResetCredentialTable,
): Readonly<PasswordResetCredentialTable> {
  for (const field of ["table", "userIdColumn", "passwordHashColumn", "epochColumn"] as const) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(credentials[field])) {
      throw new TypeError(
        `password reset credential ${field} must be a plain SQL identifier, got ${JSON.stringify(credentials[field])}`,
      );
    }
  }
  if (!Number.isInteger(credentials.initialEpoch) || credentials.initialEpoch < 0) {
    throw new TypeError("password reset credential initialEpoch must be a non-negative integer");
  }
  return Object.freeze({ ...credentials });
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function createPasswordResetToken(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashPasswordResetToken(token: string): Promise<string> {
  assertNonEmpty("token", token);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return encodeBase64Url(new Uint8Array(digest));
}
