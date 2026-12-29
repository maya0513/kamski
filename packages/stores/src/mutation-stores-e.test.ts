import { describe, expect, it } from "vite-plus/test";
import {
  createSqlMailOutboxStore,
  decodeMailOutboxRow,
  mailOutboxRowLocator,
  type AccountSqlExecutor,
  type AccountSqlStatement,
} from "./account-sql.ts";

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

describe("account sql survivor edges", () => {
  it("shows a NaN id and a numeric idempotency key in the row locator", () => {
    expect(mailOutboxRowLocator({ id: Number.NaN, idempotencyKey: 7 })).toBe(
      "(id NaN, idempotencyKey 7)",
    );
  });

  it("rejects a fractional nextAttemptAt as corrupt", () => {
    expect(() => decodeMailOutboxRow({ ...validRow, nextAttemptAt: 1000.5 })).toThrow(
      "is corrupt: nextAttemptAt does not match the table schema",
    );
  });

  it("rejects negative attempts but accepts a negative createdAt", () => {
    expect(() => decodeMailOutboxRow({ ...validRow, attempts: -1 })).toThrow(
      "is corrupt: attempts does not match the table schema",
    );
    expect(decodeMailOutboxRow({ ...validRow, createdAt: -5 }).createdAt).toBe(-5);
  });

  it("binds sent_at and the last_error clear flag only for a sent outcome", async () => {
    const batches: AccountSqlStatement[][] = [];
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async (statements) => {
        batches.push(statements);
        return [[{ id: "entry-1" }]];
      },
    };
    const outbox = createSqlMailOutboxStore(executor, { scope: "host" });
    await outbox.completeClaim(
      "entry-1",
      "token",
      { error: "smtp down", kind: "failed", nextAttemptAt: 2000 },
      false,
      1000,
    );
    await outbox.completeClaim("entry-1", "token", { kind: "sent" }, false, 1000);
    expect(batches[0]?.[0]?.params.slice(0, 6)).toEqual(["pending", 0, null, 0, "smtp down", 2000]);
    expect(batches[1]?.[0]?.params.slice(0, 6)).toEqual(["sent", 0, 1000, 1, null, null]);
  });
});

import { createSqliteMailOutboxStore } from "./account-stores-sqlite.ts";
import { migrateD1Schema } from "./d1-migration.ts";
import { openSqliteDriver } from "./sqlite-driver.ts";
import type { D1DatabaseLike, D1PreparedStatementLike, D1Value } from "@kamski-js/core";

describe("schema gate survivor edges", () => {
  it("migrates the sqlite account schema only once across calls", async () => {
    const inner = openSqliteDriver(":memory:");
    let versionTableCreates = 0;
    const driver = {
      ...inner,
      exec: (sql: string): void => {
        if (sql.includes("kamski_schema_versions")) {
          versionTableCreates += 1;
        }
        inner.exec(sql);
      },
    };
    const outbox = createSqliteMailOutboxStore({ driver });
    await outbox.list();
    await outbox.list();
    expect(versionTableCreates).toBe(1);
    outbox.close();
  });

  it("runs no migration batch when the d1 schema is already current", async () => {
    const batches: unknown[][] = [];
    const statement = (): D1PreparedStatementLike => ({
      all: async () => ({ results: [] }),
      bind: (..._values: D1Value[]) => statement(),
      first: async <T>(): Promise<T | null> => ({ version: 2 }) as T,
      run: async () => ({}),
    });
    const db: D1DatabaseLike = {
      batch: async (statements) => {
        batches.push(statements);
        return statements.map(() => ({ results: [] }));
      },
      prepare: () => statement(),
    };
    await migrateD1Schema(db, "things", [["first"], ["second"]]);
    expect(batches).toEqual([]);
  });
});
