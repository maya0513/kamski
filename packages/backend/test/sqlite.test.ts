import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

function tempStore<T>(): TempStore<T> {
  const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-")),
    path = join(dir, "sessions.db"),
    store = createSqliteSessionStore<T>({ path });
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

function schemaVersion(path: string): unknown {
  const db = new DatabaseSync(path);
  try {
    return db.prepare("SELECT version FROM kamski_schema_versions WHERE name = ?").get("sessions")
      ?.version;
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
      await expect(second.get("a")).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: undefined,
      });
      second.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("shares writes between two live instances on the same file", async () => {
    const temp = tempStore<Data>(),
      other = createSqliteSessionStore<Data>({ path: temp.path });
    await temp.store.set("a", { userId: "7" });
    await expect(other.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    await other.delete("a");
    await expect(temp.store.get("a")).resolves.toBeUndefined();
    other.close();
    temp.cleanup();
  });

  it("returns a fresh object on every get", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" });
    const first = await temp.store.get("a");
    expect(first).toEqual({ data: { userId: "7" }, expiresAt: undefined });
    if (first !== undefined) {
      first.data.userId = "mutated";
    }
    const second = await temp.store.get("a");
    expect(second).toEqual({ data: { userId: "7" }, expiresAt: undefined });
    expect(second).not.toBe(first);
    temp.cleanup();
  });
});

describe("createSqliteSessionStore expiry", () => {
  it("expires a value once its ttl has passed and removes the row on get", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" }, { ttlSeconds: 0 });
    await expect(temp.store.get("a")).resolves.toBeUndefined();
    expect(storedIds(temp.path)).toEqual([]);
    temp.cleanup();
  });

  it("sweeps expired rows when a new value is set", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" }, { ttlSeconds: 0 });
    await temp.store.set("b", { userId: "9" });
    expect(storedIds(temp.path)).toEqual(["b"]);
    temp.cleanup();
  });

  it("stamps an expiry from the ttl and keeps the value until then", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
    const expiry = storedExpiry(temp.path, "a");
    expect(typeof expiry).toBe("number");
    if (typeof expiry === "number") {
      expect(expiry).toBeGreaterThan(Date.now());
      expect(expiry).toBeLessThanOrEqual(Date.now() + 3600 * 1000);
    }
    await expect(temp.store.get("a")).resolves.toEqual({
      data: { userId: "7" },
      expiresAt: expiry,
    });
    temp.cleanup();
  });

  it("stores no expiry when no ttl is configured", async () => {
    const temp = tempStore<Data>();
    await temp.store.set("a", { userId: "7" });
    expect(storedExpiry(temp.path, "a")).toBeNull();
    await expect(temp.store.get("a")).resolves.toEqual({
      data: { userId: "7" },
      expiresAt: undefined,
    });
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

describe("createSqliteSessionStore schema versioning", () => {
  it("records the schema version in a fresh database", () => {
    const temp = tempStore<Data>();
    expect(schemaVersion(temp.path)).toBe(1);
    temp.cleanup();
  });

  it("migrates an unversioned database and keeps its rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-"));
    try {
      const path = join(dir, "sessions.db"),
        db = new DatabaseSync(path);
      db.exec(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
      );
      db.prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)").run(
        "a",
        JSON.stringify({ userId: "7" }),
      );
      db.close();
      const store = createSqliteSessionStore<Data>({ path });
      await expect(store.get("a")).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: undefined,
      });
      expect(schemaVersion(path)).toBe(1);
      store.close();
      const reopened = createSqliteSessionStore<Data>({ path });
      await expect(reopened.get("a")).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: undefined,
      });
      reopened.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refuses a database whose schema version is newer than supported", () => {
    const temp = tempStore<Data>();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?").run("sessions");
    db.close();
    expect(() => createSqliteSessionStore<Data>({ path: temp.path })).toThrow(
      'kamski sqlite schema "sessions" is at version 99, newer than the supported version 1',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });

  it("refuses an unreadable schema version", () => {
    const temp = tempStore<Data>();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = ? WHERE name = ?").run(
      "one",
      "sessions",
    );
    db.close();
    expect(() => createSqliteSessionStore<Data>({ path: temp.path })).toThrow(
      'kamski sqlite schema "sessions" has an unreadable version: one',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });

  it("rolls back and rethrows when migration cannot proceed", () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-"));
    try {
      const path = join(dir, "sessions.db"),
        db = new DatabaseSync(path);
      db.exec("CREATE TABLE kamski_schema_versions (label TEXT)");
      db.close();
      expect(() => createSqliteSessionStore<Data>({ path })).toThrow();
      const check = new DatabaseSync(path);
      try {
        const tables = check
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all()
          .map((row) => row.name as string);
        expect(tables).toEqual(["kamski_schema_versions"]);
      } finally {
        check.close();
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("createSqliteSessionStore sharing", () => {
  it("makes overwrites and deletes visible to another instance, last write winning", async () => {
    const temp = tempStore<Data>(),
      other = createSqliteSessionStore<Data>({ path: temp.path });
    await temp.store.set("a", { userId: "7" });
    await other.set("a", { userId: "8" });
    await expect(temp.store.get("a")).resolves.toEqual({
      data: { userId: "8" },
      expiresAt: undefined,
    });
    await temp.store.set("a", { userId: "9" }, { ttlSeconds: 0 });
    await expect(other.get("a")).resolves.toBeUndefined();
    await other.set("b", { userId: "1" });
    await temp.store.delete("b");
    await expect(other.get("b")).resolves.toBeUndefined();
    other.close();
    temp.cleanup();
  });

  it("shares the file with another process", async () => {
    const temp = tempStore<Data>(),
      dir = join(temp.path, ".."),
      storeModule = new URL("../src/sqlite/store.ts", import.meta.url).href,
      script = join(dir, "child.mjs");
    writeFileSync(
      script,
      [
        `import { createSqliteSessionStore } from ${JSON.stringify(storeModule)};`,
        "const store = createSqliteSessionStore({ path: process.argv[2] });",
        'if (process.argv[3] === "write") {',
        '  await store.set("child", { userId: "42" });',
        "} else {",
        '  process.stdout.write(JSON.stringify(await store.get("parent")));',
        "}",
        "store.close();",
        "",
      ].join("\n"),
    );
    execFileSync(process.execPath, [script, temp.path, "write"]);
    await expect(temp.store.get("child")).resolves.toEqual({
      data: { userId: "42" },
      expiresAt: undefined,
    });
    await temp.store.set("parent", { userId: "7" });
    const read = execFileSync(process.execPath, [script, temp.path, "read"], {
      encoding: "utf8",
    });
    expect(JSON.parse(read)).toEqual({ data: { userId: "7" } });
    temp.cleanup();
  });
});

describe("createSqliteSessionStore database settings", () => {
  it("opens the database in WAL mode", () => {
    const temp = tempStore<Data>(),
      db = new DatabaseSync(temp.path);
    try {
      expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    } finally {
      db.close();
      temp.cleanup();
    }
  });

  it("waits for a competing writer instead of failing immediately", async () => {
    const temp = tempStore<Data>(),
      dir = join(temp.path, ".."),
      ready = join(dir, "locked"),
      script = join(dir, "lock.mjs");
    writeFileSync(
      script,
      [
        'import { writeFileSync } from "node:fs";',
        'import { DatabaseSync } from "node:sqlite";',
        "const db = new DatabaseSync(process.argv[2]);",
        'db.exec("BEGIN IMMEDIATE");',
        'writeFileSync(process.argv[3], "locked");',
        "setTimeout(() => {",
        '  db.exec("COMMIT");',
        "  db.close();",
        "}, 300);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script, temp.path, ready], { stdio: "ignore" }),
      exited = new Promise<void>((resolvePromise) => {
        child.once("exit", () => {
          resolvePromise();
        });
      });
    while (!existsSync(ready)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    await temp.store.set("a", { userId: "7" });
    await exited;
    await expect(temp.store.get("a")).resolves.toEqual({
      data: { userId: "7" },
      expiresAt: undefined,
    });
    temp.cleanup();
  });
});

describe("migrateSqliteSchema recorded versions", () => {
  it("refuses a negative recorded version", () => {
    const temp = tempStore<Data>();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = -1 WHERE name = ?").run("sessions");
    db.close();
    expect(() => createSqliteSessionStore<Data>({ path: temp.path })).toThrow(
      'kamski sqlite schema "sessions" has an unreadable version: -1',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });
});
