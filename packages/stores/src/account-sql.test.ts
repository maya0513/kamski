import { describe, expect, it } from "vite-plus/test";
import {
  createSqlMailOutboxStore,
  createSqlPasswordResetStore,
  type AccountSqlExecutor,
} from "./account-sql.ts";

const credentials = {
  epochColumn: "auth_version",
  initialEpoch: 1,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

const validRow: Record<string, unknown> = {
  attempts: 1,
  body: "reset link",
  createdAt: 1000,
  id: "entry-1",
  idempotencyKey: "key-1",
  lastError: null,
  leaseExpiresAt: null,
  nextAttemptAt: 1000,
  recipient: "mina@example.com",
  sentAt: null,
  status: "pending",
  subject: "Reset your password",
};

function executorReturning(results: Record<string, unknown>[][]): AccountSqlExecutor {
  return {
    ensure: async () => undefined,
    query: async () => results[0] ?? [],
    transact: async () => results,
  };
}

describe("account sql row decoding", () => {
  it("lists a well-formed outbox row as declared", async () => {
    const outbox = createSqlMailOutboxStore(executorReturning([[validRow]]), { scope: "host" });
    expect(await outbox.list()).toEqual([validRow]);
  });

  it.each([
    ["id", 7],
    ["body", 7],
    ["attempts", "1"],
    ["nextAttemptAt", "soon"],
    ["status", "queued"],
  ])("rejects an outbox row whose %s is corrupt", async (field, value) => {
    const outbox = createSqlMailOutboxStore(
      executorReturning([[{ ...validRow, [field]: value }]]),
      {
        scope: "host",
      },
    );
    await expect(outbox.list()).rejects.toThrow(
      `mail outbox row is corrupt: ${field} does not match the table schema`,
    );
  });

  it("rejects a claimed outbox row without a body", async () => {
    const outbox = createSqlMailOutboxStore(executorReturning([[{ ...validRow, body: null }]]), {
      scope: "host",
    });
    await expect(outbox.claimDue(1000, 1, 5000)).rejects.toThrow(
      "mail outbox row is corrupt: body does not match the table schema",
    );
  });

  it("rejects a duplicate outbox row whose status is corrupt", async () => {
    const outbox = createSqlMailOutboxStore(
      executorReturning([[], [{ id: "entry-1", status: "queued" }]]),
      { scope: "host" },
    );
    await expect(
      outbox.insertIfAbsent(
        {
          body: "reset link",
          idempotencyKey: "key-1",
          recipient: "mina@example.com",
          subject: "Reset your password",
        },
        1000,
      ),
    ).rejects.toThrow("mail outbox row is corrupt: status does not match the table schema");
  });

  it("rejects a duplicate outbox answer without the existing row", async () => {
    const outbox = createSqlMailOutboxStore(executorReturning([[], []]), { scope: "host" });
    await expect(
      outbox.insertIfAbsent(
        {
          body: "reset link",
          idempotencyKey: "key-1",
          recipient: "mina@example.com",
          subject: "Reset your password",
        },
        1000,
      ),
    ).rejects.toThrow("mail outbox row is corrupt: id does not match the table schema");
  });

  it("rejects a redeemed password reset row whose epoch is corrupt", async () => {
    const reset = createSqlPasswordResetStore(
      executorReturning([[], [], [{ epoch: "2", userId: "u-1" }]]),
      credentials,
      { scope: "host" },
    );
    await expect(
      reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now: 1000,
        passwordHash: "hash",
        tokenHash: "token-hash",
      }),
    ).rejects.toThrow("password reset row is corrupt: epoch does not match the table schema");
  });
});
