import { describe, expect, it } from "vite-plus/test";
import {
  assertIssuePasswordResetInput,
  assertPasswordResetCredentialTable,
  assertPasswordResetStore,
  assertRedeemPasswordResetInput,
  createPasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetStore,
} from "./password-reset-store.ts";

const store: PasswordResetStore = {
  atomicity: "transactional",
  scope: "host",
  issueReplacingPreviousAndEnqueueingMailAtomically: async () => {},
  redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => ({ kind: "invalid" }),
};

describe("password reset store declaration", () => {
  it("accepts only a transactional store with both atomic operations", () => {
    expect(assertPasswordResetStore(store)).toBe(store);
    for (const value of [
      null,
      "store",
      { ...store, atomicity: undefined },
      { ...store, atomicity: "single-process" },
      { ...store, scope: undefined },
      { ...store, scope: "global" },
      { ...store, issueReplacingPreviousAndEnqueueingMailAtomically: undefined },
      { ...store, redeemClaimingTokenUpdatingPasswordAndEpochAtomically: undefined },
      Object.assign(() => {}, store),
    ]) {
      expect(() => assertPasswordResetStore(value)).toThrow("cannot issue and redeem atomically");
    }
  });

  it("validates issue and redeem inputs", () => {
    const issue = {
      expiresAt: 2000,
      mail: {
        body: "body",
        idempotencyKey: "key",
        recipient: "mina@example.com",
        subject: "Reset",
      },
      now: 1000,
      tokenHash: "hash",
      userId: "u-1",
    };
    expect(() => {
      assertIssuePasswordResetInput(issue);
    }).not.toThrow();
    expect(() => {
      assertIssuePasswordResetInput({ ...issue, userId: "" });
    }).toThrow("userId");
    expect(() => {
      assertIssuePasswordResetInput({ ...issue, tokenHash: "" });
    }).toThrow("tokenHash");
    expect(() => {
      assertIssuePasswordResetInput({ ...issue, expiresAt: 1000 });
    }).toThrow("expiresAt");
    expect(() => {
      assertIssuePasswordResetInput({ ...issue, expiresAt: 1000.5 });
    }).toThrow("expiresAt");
    expect(() => {
      assertIssuePasswordResetInput({ ...issue, mail: { ...issue.mail, body: "" } });
    }).toThrow("body");
    expect(() => {
      assertRedeemPasswordResetInput({ now: 0, passwordHash: "hash", tokenHash: "token" });
    }).not.toThrow();
    expect(() => {
      assertRedeemPasswordResetInput({ now: 0, passwordHash: "", tokenHash: "token" });
    }).toThrow("passwordHash");
    expect(() => {
      assertRedeemPasswordResetInput({ now: 0, passwordHash: "hash", tokenHash: "" });
    }).toThrow("tokenHash");
  });

  it("validates the credential table declaration as plain identifiers", () => {
    const credentials = {
      epochColumn: "auth_version",
      initialEpoch: 1,
      passwordHashColumn: "password_hash",
      table: "user_credentials",
      userIdColumn: "user_id",
    };
    expect(assertPasswordResetCredentialTable(credentials)).toEqual(credentials);
    expect(Object.isFrozen(assertPasswordResetCredentialTable(credentials))).toBe(true);
    for (const field of ["table", "userIdColumn", "passwordHashColumn", "epochColumn"] as const) {
      expect(() =>
        assertPasswordResetCredentialTable({ ...credentials, [field]: "x; DROP TABLE users" }),
      ).toThrow(field);
    }
    expect(() => assertPasswordResetCredentialTable({ ...credentials, initialEpoch: -1 })).toThrow(
      "initialEpoch",
    );
    expect(() => assertPasswordResetCredentialTable({ ...credentials, initialEpoch: 0.5 })).toThrow(
      "initialEpoch",
    );
  });
});

describe("password reset tokens", () => {
  it("creates 32 random bytes as base64url and hashes deterministically", async () => {
    const first = createPasswordResetToken(),
      second = createPasswordResetToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(second).not.toBe(first);
    const hash = await hashPasswordResetToken(first);
    expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(hash).not.toBe(first);
    expect(await hashPasswordResetToken(first)).toBe(hash);
    expect(await hashPasswordResetToken(second)).not.toBe(hash);
    await expect(hashPasswordResetToken("")).rejects.toThrow("token");
  });
});
