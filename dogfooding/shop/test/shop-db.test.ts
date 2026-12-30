import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShopDb } from "../server/shop-db.ts";
import { createShopDbCore } from "../server/shop-db-core.ts";
import { nodeSqliteExecutor, resolveDatabasePath } from "../server/shop-db-node.ts";

describe("resolveDatabasePath", () => {
  it("prefers an explicit path, then memory under test, then the data file", () => {
    expect(resolveDatabasePath({ NODE_ENV: "test", SHOP_DATABASE_PATH: "/tmp/shop.db" })).toBe(
      "/tmp/shop.db",
    );
    expect(resolveDatabasePath({ NODE_ENV: "test", SHOP_DATABASE_PATH: "" })).toBe(":memory:");
    expect(resolveDatabasePath({ NODE_ENV: "test" })).toBe(":memory:");
    expect(resolveDatabasePath({})).toMatch(/\.data[/\\]corner-shop\.db$/u);
  });
});

describe("nodeSqliteExecutor", () => {
  it("runs, gets, and lists rows as arrays for the drizzle proxy", async () => {
    const client = new DatabaseSync(":memory:");
    const execute = nodeSqliteExecutor(client);
    expect(await execute("CREATE TABLE t (id INTEGER, name TEXT)", [], "run")).toEqual({
      rows: [],
    });
    await execute("INSERT INTO t VALUES (?, ?)", [1, "one"], "run");
    await execute("INSERT INTO t VALUES (?, ?)", [2, "two"], "run");
    expect(await execute("SELECT id, name FROM t WHERE id = ?", [1], "get")).toEqual({
      rows: [1, "one"],
    });
    expect(await execute("SELECT id, name FROM t WHERE id = ?", [9], "get")).toEqual({
      rows: [],
    });
    expect(await execute("SELECT id, name FROM t ORDER BY id", [], "all")).toEqual({
      rows: [
        [1, "one"],
        [2, "two"],
      ],
    });
    expect(await execute("SELECT name FROM t ORDER BY id", [], "values")).toEqual({
      rows: [["one"], ["two"]],
    });
    client.close();
  });
});

describe("createShopDb", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("creates the database file and its parent directory when a path is configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "corner-shop-"));
    try {
      const env = { SHOP_DATABASE_PATH: join(dir, "nested", "shop.db") };
      const { db } = createShopDb(env);
      expect((await db.stockLevels())["canvas-tote"]).toBe(14);
      const reopened = createShopDb(env);
      expect((await reopened.db.stockLevels())["canvas-tote"]).toBe(14);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("keeps serving queued writes after one write rejects", async () => {
    const failing = {
      run: async () => {
        throw new Error("database unavailable");
      },
    } as unknown as SqliteRemoteDatabase;
    const db = createShopDbCore(failing);
    const input = {
      address: "1 Corner Lane",
      couponCode: undefined,
      lines: [{ name: "Canvas tote bag", price: 2400, productId: "canvas-tote", qty: 1 }],
      subtotal: 2400,
      userId: "u-mina",
      userName: "Mina",
    };
    await expect(db.placeOrder(input)).rejects.toThrow("database unavailable");
    await expect(db.cancelOrder("u-mina", "order-1")).rejects.toThrow("database unavailable");
  });

  it("lets only one of two connections redeem the same reset token", async () => {
    const dir = mkdtempSync(join(tmpdir(), "corner-shop-"));
    try {
      const env = { SHOP_DATABASE_PATH: join(dir, "shop.db") };
      const first = createShopDb(env),
        second = createShopDb(env);
      await first.passwordReset.issueReplacingPreviousAndEnqueueingMailAtomically({
        expiresAt: 9000,
        mail: {
          body: "Reset your password",
          idempotencyKey: "outbox-1",
          recipient: "mina@example.com",
          subject: "Password reset",
        },
        now: 1000,
        tokenHash: "token-hash",
        userId: "u-mina",
      });
      const redeem = (store: typeof first.passwordReset, passwordHash: string) =>
        store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
          now: 2000,
          passwordHash,
          tokenHash: "token-hash",
        });
      const results = await Promise.all([
        redeem(first.passwordReset, "hash-one"),
        redeem(second.passwordReset, "hash-two"),
      ]);
      expect(results.filter((result) => result.kind === "redeemed")).toHaveLength(1);
      expect(results.filter((result) => result.kind === "invalid")).toEqual([{ kind: "invalid" }]);
      expect((await first.db.credentialFor("u-mina"))?.authVersion).toBe(2);
      expect(await second.mailOutbox.list()).toHaveLength(1);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
