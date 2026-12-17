import { describe, expect, it } from "vite-plus/test";
import { createD1SessionStore } from "./d1.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";

interface Data {
  userId: string;
}

describe("createD1SessionStore awaiting d1 operations", () => {
  it("does not settle the first operation until the migration batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({ compat, gate, gateBatch: (_sqls, count) => count === 1, preparedSql }),
      );
    gate.arm();
    const setting = store.set("a", { userId: "7" });
    await expectPending(setting);
    gate.release();
    await setting;
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });

  it("does not re-run applied migrations for a second store instance", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      db = gatedDb({ compat, gate, gateBatch: (_sqls, count) => count === 1, preparedSql }),
      first = createD1SessionStore<Data>(db);
    await first.set("a", { userId: "7" });
    preparedSql.length = 0;
    const second = createD1SessionStore<Data>(db);
    await expect(second.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    expect(preparedSql.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS sessions"))).toBe(
      false,
    );
    compat.close();
  });

  it("does not settle get of an expired row until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({
          compat,
          gate,
          preparedSql,
          gateBatch: (_sqls, count) => count === 1,
          gateRun: (sql) => sql.startsWith("DELETE FROM sessions WHERE id"),
        }),
      );
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("old", JSON.stringify({ userId: "7" }), Date.now() - 1000);
    gate.arm();
    const reading = store.get("old");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });

  it("does not settle get of an unreadable row until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({
          compat,
          gate,
          preparedSql,
          gateBatch: (_sqls, count) => count === 1,
          gateRun: (sql) => sql.startsWith("DELETE FROM sessions WHERE id"),
        }),
      );
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("blob", new Uint8Array([0, 1, 2]));
    gate.arm();
    const reading = store.get("blob");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });
});
