import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import { decodeSessionRow } from "./session-entry.ts";
import { assertSessionStore, createMemorySessionStore } from "./session-store.ts";
import { createD1SessionStore } from "./session-store-d1.ts";
import { createSqliteSessionStore } from "./session-store-sqlite.ts";
import { openSqliteDriver } from "./sqlite-driver.ts";
import { sqliteStoreScope } from "./sqlite-scope.ts";
import { createStoreValueCodec } from "./store-encryption.ts";

const KEY = "0123456789abcdef0123456789abcdef";

interface Data {
  userId: string;
}

describe("session survivor edges", () => {
  it("treats a session row expiring exactly now as expired", () => {
    expect(decodeSessionRow('{"userId":"7"}', 1000, 1000)).toBeUndefined();
    expect(decodeSessionRow('{"userId":"7"}', 1001, 1000)).toEqual({
      data: { userId: "7" },
      expiresAt: 1001,
    });
  });

  it("decodes a d1 value encrypted under the session kind", async () => {
    const compat = createD1Compat();
    const store = createD1SessionStore<Data>(compat.db, { encryption: { key: KEY } });
    await store.set("a", { userId: "7" });
    const codec = createStoreValueCodec({ key: KEY }, "session");
    compat.raw
      .prepare("UPDATE sessions SET data = ? WHERE id = ?")
      .run(await codec.encode(JSON.stringify({ userId: "8" }), "a"), "a");
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "8" }, expiresAt: undefined });
    compat.close();
  });

  it("does not settle d1 updateIfPresent until the expired row delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) => sql.startsWith("DELETE FROM sessions WHERE id = ? AND expires_at"),
          preparedSql,
        }),
      );
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("old", JSON.stringify({ userId: "7" }), Date.now() - 1000);
    gate.arm();
    const updating = store.updateIfPresent?.("old", { userId: "8" }) ?? Promise.resolve(true);
    await expectPending(updating);
    gate.release();
    await expect(updating).resolves.toBe(false);
    compat.close();
  });

  it("decodes a sqlite value encrypted under the session kind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-session-"));
    try {
      const path = join(dir, "app.db");
      const first = createSqliteSessionStore<Data>({ encryption: { key: KEY }, path });
      await first.set("a", { userId: "7" });
      first.close();
      const codec = createStoreValueCodec({ key: KEY }, "session");
      const driver = openSqliteDriver(path);
      driver
        .prepare("UPDATE sessions SET data = ? WHERE id = ?")
        .run(await codec.encode(JSON.stringify({ userId: "8" }), "a"), "a");
      driver.close();
      const second = createSqliteSessionStore<Data>({ encryption: { key: KEY }, path });
      await expect(second.get("a")).resolves.toEqual({
        data: { userId: "8" },
        expiresAt: undefined,
      });
      second.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("throws a plain Error, not a TypeError, for a store missing an operation", () => {
    let caught: unknown;
    try {
      assertSessionStore(
        { get: async () => undefined, scope: "process", set: async () => undefined },
        "store",
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
  });

  it("refreshes eviction order when re-setting a memory session", async () => {
    const store = createMemorySessionStore<Data>({ maxEntries: 2 });
    await store.set("a", { userId: "1" });
    await store.set("b", { userId: "2" });
    await store.set("a", { userId: "3" });
    await store.set("c", { userId: "4" });
    await expect(store.get("a")).resolves.toMatchObject({ data: { userId: "3" } });
    await expect(store.get("b")).resolves.toBeUndefined();
    await expect(store.get("c")).resolves.toMatchObject({ data: { userId: "4" } });
  });
});

describe("sqlite scope survivor edges", () => {
  it("only treats file: paths as uri paths", () => {
    expect(sqliteStoreScope("12345:memory:")).toBe("host");
    expect(sqliteStoreScope("file:mode=memory")).toBe("host");
    expect(sqliteStoreScope("file:app.db?mode=memory")).toBe("process");
    expect(sqliteStoreScope("file:app.db")).toBe("host");
  });
});

describe("store encryption survivor edges", () => {
  it("rejects an empty secret name with a TypeError at codec creation", () => {
    expect(() =>
      createStoreValueCodec({ secret: { developmentDefault: KEY, name: "" } }, "session"),
    ).toThrow(TypeError);
    expect(() =>
      createStoreValueCodec({ secret: { developmentDefault: KEY, name: "" } }, "session"),
    ).toThrow("secret name must be a non-empty string");
  });

  it("rejects a null secret with the secret name message", () => {
    expect(() => createStoreValueCodec({ secret: null as never }, "session")).toThrow(
      "secret name must be a non-empty string",
    );
  });

  it("rejects a secret whose development default is too short at codec creation", () => {
    expect(() =>
      createStoreValueCodec({ secret: { developmentDefault: "short", name: "KEY" } }, "session"),
    ).toThrow("KEY development default must be at least 32 bytes");
  });

  it("decodes base64url values containing - and _", async () => {
    const codec = createStoreValueCodec({ key: KEY }, "page-cache");
    await expect(
      codec.decode(
        "kamski-enc-v1.CWL7SdO_1fgiLmtK.BmzQsrZx5JjheBRg_TA38Iz3-IvFJ99x6oWgGjglhwMXBRfMlY1Q9I3AZtv48uuBwK9b",
        "ctx",
      ),
    ).resolves.toBe("hello world, hello mutation testing");
  });

  it("rejects a value with a different prefix", async () => {
    const codec = createStoreValueCodec({ key: KEY }, "page-cache");
    await expect(
      codec.decode(
        "other-v1.CWL7SdO_1fgiLmtK.BmzQsrZx5JjheBRg_TA38Iz3-IvFJ99x6oWgGjglhwMXBRfMlY1Q9I3AZtv48uuBwK9b",
        "ctx",
      ),
    ).resolves.toBeUndefined();
  });
});
