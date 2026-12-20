import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle, type RemoteCallback, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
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
      vi.stubEnv("SHOP_DATABASE_PATH", join(dir, "nested", "shop.db"));
      const db = createShopDb();
      expect((await db.stockLevels())["canvas-tote"]).toBe(14);
      const reopened = createShopDb();
      expect((await reopened.stockLevels())["canvas-tote"]).toBe(14);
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

  it("lets only one of two instances redeem the same reset token", async () => {
    const client = new DatabaseSync(":memory:");
    try {
      const execute = nodeSqliteExecutor(client);
      let releaseClaims = (): void => {};
      const claimsReleased = new Promise<void>((resolve) => {
        releaseClaims = resolve;
      });
      let claims = 0;
      const gated: RemoteCallback = async (query, params, method) => {
        if (query.includes("returning")) {
          claims += 1;
          if (claims === 2) {
            releaseClaims();
          }
          await claimsReleased;
        }
        return execute(query, params, method);
      };
      const first = createShopDbCore(drizzle(gated));
      const second = createShopDbCore(drizzle(gated));
      await first.issuePasswordReset({
        body: "Reset your password",
        expiresAt: 9000,
        now: 1000,
        outboxId: "outbox-1",
        recipient: "mina@example.com",
        subject: "Password reset",
        tokenHash: "token-hash",
        userId: "u-mina",
      });
      const results = await Promise.all([
        first.redeemPasswordReset("token-hash", "hash-one", 2000),
        second.redeemPasswordReset("token-hash", "hash-two", 2000),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false }]);
    } finally {
      client.close();
    }
  });
});
