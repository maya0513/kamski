import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createSqlMailOutboxStore, type AccountSqlExecutor } from "./account-sql.ts";
import { createSqlPasswordResetStore } from "./password-reset-sql.ts";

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
  html: null,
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
    ["html", 7],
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
      `is corrupt: ${field} does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry`,
    );
    await expect(outbox.list()).rejects.toThrow('idempotencyKey "key-1"');
  });

  it("quarantines a claimed outbox row without a body instead of throwing", async () => {
    const outbox = createSqlMailOutboxStore(executorReturning([[{ ...validRow, body: null }]]), {
      scope: "host",
    });
    const claim = await outbox.claimDue(1000, 1, 5000);
    expect(claim.claimed).toEqual([]);
    expect(claim.corrupt).toEqual([
      'mail outbox row (id "entry-1", idempotencyKey "key-1") is corrupt: body does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry',
    ]);
  });

  it("names a corrupt row with no readable identifying field as such", async () => {
    const outbox = createSqlMailOutboxStore(
      executorReturning([[{ ...validRow, id: null, idempotencyKey: null }]]),
      { scope: "host" },
    );
    await expect(outbox.list()).rejects.toThrow(
      "mail outbox row (no identifying field is readable) is corrupt: id does not match the table schema",
    );
  });

  it("claims the readable rows and quarantines each corrupt row by its locator", async () => {
    const calls: { params: unknown[]; sql: string }[][] = [];
    const batches: Record<string, unknown>[][][] = [
      [
        [{ ...validRow, rowId: 11, status: "queued" }],
        [{ ...validRow, id: "entry-2", idempotencyKey: "key-2" }],
        [{ ...validRow, id: 7, idempotencyKey: "key-3", status: "queued" }],
        [{ ...validRow, body: null, id: "entry-4", idempotencyKey: "key-4" }],
      ],
      [[], [], []],
    ];
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async (statements) => {
        calls.push(statements);
        return batches.shift() ?? [];
      },
    };
    const outbox = createSqlMailOutboxStore(executor, { scope: "host" });
    const claim = await outbox.claimDue(1000, 4, 5000);
    expect(claim.claimed.map((entry) => entry.entry.id)).toEqual(["entry-2"]);
    expect(claim.corrupt).toHaveLength(3);
    expect(claim.corrupt[0]).toContain('id "entry-1", idempotencyKey "key-1", rowId 11');
    expect(claim.corrupt[1]).toContain('id 7, idempotencyKey "key-3"');
    expect(claim.corrupt[2]).toContain('id "entry-4", idempotencyKey "key-4"');
    const quarantine = calls[1] as { params: unknown[]; sql: string }[];
    expect(quarantine).toHaveLength(3);
    expect(quarantine[0]?.sql).toContain("status = 'dead'");
    expect(quarantine[0]?.sql).toContain("WHERE rowid = ?");
    expect(quarantine[0]?.params[0]).toBe(claim.corrupt[0]);
    expect(quarantine[0]?.params[1]).toBe(11);
    expect(quarantine[0]?.params[2]).toBe(calls[0]?.[0]?.params[0]);
    expect(quarantine[1]?.sql).toContain("WHERE idempotency_key = ?");
    expect(quarantine[1]?.params[1]).toBe("key-3");
    expect(quarantine[2]?.sql).toContain("WHERE id = ?");
    expect(quarantine[2]?.params[1]).toBe("entry-4");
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
    ).rejects.toThrow(
      'mail outbox row (id "entry-1", idempotencyKey "key-1") is corrupt: status does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry',
    );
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
    ).rejects.toThrow(
      'mail outbox row (idempotencyKey "key-1") is corrupt: id does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry',
    );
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
    ).rejects.toThrow(
      'password reset row (userId "u-1") is corrupt: epoch does not match the table schema; fix or delete that credential row in user_credentials, then retry',
    );
  });
});

describe("account sql store declarations and quarantine", () => {
  it("names each sql store factory when its scope is undeclared", () => {
    const executor = executorReturning([]);
    expect(() => createSqlMailOutboxStore(executor, {} as never)).toThrow(
      'createSqlMailOutboxStore must declare scope "process", "host", or "shared"',
    );
    expect(() => createSqlPasswordResetStore(executor, credentials, {} as never)).toThrow(
      'createSqlPasswordResetStore must declare scope "process", "host", or "shared"',
    );
  });

  it("names the rowId of a corrupt duplicate outbox row", async () => {
    const outbox = createSqlMailOutboxStore(
      executorReturning([[], [{ id: "entry-1", rowId: 7, status: "queued" }]]),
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
    ).rejects.toThrow(
      'mail outbox row (id "entry-1", idempotencyKey "key-1", rowId 7) is corrupt: status does not match the table schema',
    );
  });

  it("waits for the corrupt-row quarantine before returning the claim", async () => {
    const gate = Promise.withResolvers<Record<string, unknown>[][]>();
    let calls = 0;
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async () => {
        calls += 1;
        return calls === 1 ? [[{ ...validRow, body: null }]] : gate.promise;
      },
    };
    const outbox = createSqlMailOutboxStore(executor, { scope: "host" });
    const claiming = outbox.claimDue(1000, 1, 5000);
    await expectPending(claiming);
    expect(calls).toBe(2);
    gate.resolve([[]]);
    const claim = await claiming;
    expect(claim.claimed).toEqual([]);
    expect(claim.corrupt).toHaveLength(1);
  });

  it("propagates a quarantine failure instead of returning the claim", async () => {
    let calls = 0;
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async () => {
        calls += 1;
        if (calls === 1) {
          return [[{ ...validRow, body: null }]];
        }
        throw new Error("quarantine write failed");
      },
    };
    const outbox = createSqlMailOutboxStore(executor, { scope: "host" });
    await expect(outbox.claimDue(1000, 1, 5000)).rejects.toThrow("quarantine write failed");
  });
});
