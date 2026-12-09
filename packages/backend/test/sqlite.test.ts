import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createSqliteSessionStore, type SqliteSessionStore } from "../src/sqlite/store.ts";
import {
  describeSessionStoreContract,
  type SessionStoreContractData,
} from "./session-store-contract.ts";

interface Data {
  userId: string;
}

interface TempStore<T> {
  cleanup(): void;
  path: string;
  store: SqliteSessionStore<T>;
}

function tempStore<T>(ttlSeconds?: number): TempStore<T> {
  const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-")),
    path = join(dir, "sessions.db"),
    store = createSqliteSessionStore<T>(ttlSeconds === undefined ? { path } : { path, ttlSeconds });
  return {
    cleanup: (): void => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    path,
    store,
  };
}

function storedIds(path: string): string[] {
  const db = new DatabaseSync(path);
  try {
    return db
      .prepare("SELECT id FROM sessions ORDER BY id")
      .all()
      .map((row) => row.id as string);
  } finally {
    db.close();
  }
}

function storedExpiry(path: string, id: string): unknown {
  const db = new DatabaseSync(path);
  try {
    return db.prepare("SELECT expires_at FROM sessions WHERE id = ?").get(id)?.expires_at;
  } finally {
    db.close();
  }
}

function insertRawRow(path: string, id: string, data: string | Uint8Array): void {
  const db = new DatabaseSync(path);
  try {
    db.prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)").run(id, data);
  } finally {
    db.close();
  }
}

describeSessionStoreContract("createSqliteSessionStore", () => {
  const temp = tempStore<SessionStoreContractData>();
  return {
    cleanup: () => {
      temp.cleanup();
    },
    store: temp.store,
  };
});

describe("createSqliteSessionStore persistence", () => {
  it("persists values across store instances on the same file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-"));
    try {
      const path = join(dir, "sessions.db"),
        first = createSqliteSessionStore<Data>({ path });
      await first.set("a", { userId: "7" });
      first.close();
      const second = createSqliteSessionStore<Data>({ path });
      await expect(second.get("a")).resolves.toEqual({ userId: "7" });
      second.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("shares writes between two live instances on the same file", async () => {
    const temp = tempStore<Data>(),
      other = createSqliteSessionStore<Data>({ path: temp.path });
    await temp.store.set("a", { userId: "7" });
    await expect(other.get("a")).resolves.toEqual({ userId: "7" });
    await other.delete("a");
    await expect(temp.store.get("a")).resolves.toBeUndefined();
    other.close();
    temp.cleanup();
  });

  it("returns a fresh object on every get", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" });
    const first = await temp.store.get("a");
    expect(first).toEqual({ userId: "7" });
    if (first !== undefined) {
      first.userId = "mutated";
    }
    const second = await temp.store.get("a");
    expect(second).toEqual({ userId: "7" });
    expect(second).not.toBe(first);
    temp.cleanup();
  });
});

describe("createSqliteSessionStore expiry", () => {
  it("expires a value once its ttl has passed and removes the row on get", async () => {
    const temp = tempStore<Data>(0);
    await temp.store.set("a", { userId: "7" });
    await expect(temp.store.get("a")).resolves.toBeUndefined();
    expect(storedIds(temp.path)).toEqual([]);
    temp.cleanup();
  });

  it("sweeps expired rows when a new value is set", async () => {
    const temp = tempStore<Data>(0);
    await temp.store.set("a", { userId: "7" });
    await temp.store.set("b", { userId: "9" });
    expect(storedIds(temp.path)).toEqual(["b"]);
    temp.cleanup();
  });

  it("stamps an expiry from the ttl and keeps the value until then", async () => {
    const temp = tempStore<Data>(3600);
    await temp.store.set("a", { userId: "7" });
    const expiry = storedExpiry(temp.path, "a");
    expect(typeof expiry).toBe("number");
    if (typeof expiry === "number") {
      expect(expiry).toBeGreaterThan(Date.now());
      expect(expiry).toBeLessThanOrEqual(Date.now() + 3600 * 1000);
    }
    await expect(temp.store.get("a")).resolves.toEqual({ userId: "7" });
    temp.cleanup();
  });

  it("stores no expiry when no ttl is configured", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" });
    expect(storedExpiry(temp.path, "a")).toBeNull();
    await expect(temp.store.get("a")).resolves.toEqual({ userId: "7" });
    temp.cleanup();
  });

  it("treats rows it cannot read as missing and removes them", async () => {
    const temp = tempStore<Data>();
    insertRawRow(temp.path, "blob", new Uint8Array([0, 1, 2]));
    insertRawRow(temp.path, "broken", "{not json");
    await expect(temp.store.get("blob")).resolves.toBeUndefined();
    await expect(temp.store.get("broken")).resolves.toBeUndefined();
    expect(storedIds(temp.path)).toEqual([]);
    temp.cleanup();
  });
});
