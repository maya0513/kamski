import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vite-plus/test";
import { createD1SessionStore } from "./d1.ts";
import { createMemorySessionStore } from "./index.ts";
import { createSqliteSessionStore } from "./sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";

interface Data {
  userId: string;
}

describe("createMemorySessionStore expiry sweep", () => {
  it("sweeps expired entries when another value is set", async () => {
    const store = createMemorySessionStore<Data>(),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.set("a", { userId: "7" }, { ttlSeconds: 1 });
      await store.set("d", { userId: "10" });
      await store.set("c", { userId: "8" }, { ttlSeconds: 10 });
      await store.set("e", { userId: "11" }, { ttlSeconds: 20 });
      now.mockReturnValue(2000);
      await store.set("b", { userId: "9" });
      now.mockReturnValue(1000);
      await expect(store.get("a")).resolves.toBeUndefined();
      await expect(store.get("b")).resolves.toEqual({
        data: { userId: "9" },
        expiresAt: undefined,
      });
      await expect(store.get("c")).resolves.toEqual({ data: { userId: "8" }, expiresAt: 11_000 });
    } finally {
      now.mockRestore();
    }
  });

  it("sweeps entries already past expiry before evicting live entries at capacity", async () => {
    const store = createMemorySessionStore<Data>({ maxEntries: 2 }),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.set("live", { userId: "7" });
      await store.set("expiring", { userId: "8" }, { ttlSeconds: 1 });
      now.mockReturnValue(3000);
      await store.set("new", { userId: "9" });
      await expect(store.get("live")).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: undefined,
      });
      await expect(store.get("expiring")).resolves.toBeUndefined();
      await expect(store.get("new")).resolves.toEqual({
        data: { userId: "9" },
        expiresAt: undefined,
      });
    } finally {
      now.mockRestore();
    }
  });
});

describe("sqlite and d1 session store expiry sweep skipping", () => {
  it("sqlite: does not sweep externally expired rows until the tracked expiry is due", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sweep-")),
      path = join(dir, "sessions.db"),
      store = createSqliteSessionStore<Data>({ path });
    await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
    const raw = new DatabaseSync(path);
    raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("expired", JSON.stringify({ userId: "9" }), Date.now() - 1000);
    raw.close();
    await store.set("c", { userId: "8" }, { ttlSeconds: 3600 });
    const check = new DatabaseSync(path);
    expect(
      check
        .prepare("SELECT id FROM sessions ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["a", "c", "expired"]);
    check.close();
    await expect(store.get("expired")).resolves.toBeUndefined();
    store.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it("sqlite: learns the earliest expiry at open and skips the sweep until due", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sweep-")),
      path = join(dir, "sessions.db"),
      first = createSqliteSessionStore<Data>({ path });
    await first.set("a", { userId: "7" }, { ttlSeconds: 3600 });
    first.close();
    const store = createSqliteSessionStore<Data>({ path }),
      raw = new DatabaseSync(path);
    raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("expired", JSON.stringify({ userId: "9" }), Date.now() - 1000);
    raw.close();
    await store.set("c", { userId: "8" }, { ttlSeconds: 3600 });
    const check = new DatabaseSync(path);
    expect(
      check
        .prepare("SELECT id FROM sessions ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["a", "c", "expired"]);
    check.close();
    store.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it("sqlite: rolls back a failed set so the next write can proceed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sweep-")),
      path = join(dir, "sessions.db"),
      store = createSqliteSessionStore<Data>({ path });
    await store.set("expired", { userId: "7" }, { ttlSeconds: 0 });
    const raw = new DatabaseSync(path);
    raw.exec(
      "CREATE TRIGGER refuse_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    await expect(store.set("b", { userId: "8" })).rejects.toThrow("refused");
    expect(
      raw
        .prepare("SELECT id FROM sessions ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["expired"]);
    raw.exec("DROP TRIGGER refuse_insert");
    raw.close();
    await store.set("b", { userId: "8" });
    await expect(store.get("b")).resolves.toMatchObject({ data: { userId: "8" } });
    store.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it("d1: does not sweep externally expired rows until the tracked expiry is due", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("expired", JSON.stringify({ userId: "9" }), Date.now() - 1000);
    await store.set("c", { userId: "8" }, { ttlSeconds: 3600 });
    expect(
      compat.raw
        .prepare("SELECT id FROM sessions ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["a", "c", "expired"]);
    await expect(store.get("expired")).resolves.toBeUndefined();
    compat.close();
  });

  it("d1: treats a batch result without an earliest row as no tracked expiry", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>({
        batch: async (statements) => {
          await compat.db.batch(statements as never);
          return [];
        },
        prepare: (sql) => compat.db.prepare(sql),
      });
    await store.set("a", { userId: "7" }, { ttlSeconds: 0 });
    await store.set("b", { userId: "8" }, { ttlSeconds: 3600 });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("expired", JSON.stringify({ userId: "9" }), Date.now() - 1000);
    await store.set("c", { userId: "10" }, { ttlSeconds: 3600 });
    expect(
      compat.raw
        .prepare("SELECT id FROM sessions ORDER BY id")
        .all()
        .map((row) => row.id),
    ).toEqual(["b", "c", "expired"]);
    compat.close();
  });
});

describe("sqlite and d1 session store expiry sweep when due", () => {
  it("sqlite: sweeps again when the next tracked expiry becomes due", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sweep-")),
      path = join(dir, "sessions.db"),
      store = createSqliteSessionStore<Data>({ path }),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.set("a", { userId: "7" }, { ttlSeconds: 1 });
      await store.set("b", { userId: "8" }, { ttlSeconds: 10 });
      now.mockReturnValue(3000);
      await store.set("c", { userId: "9" }, { ttlSeconds: 3600 });
      now.mockReturnValue(12_000);
      await store.set("d", { userId: "10" }, { ttlSeconds: 3600 });
      const check = new DatabaseSync(path);
      expect(
        check
          .prepare("SELECT id FROM sessions ORDER BY id")
          .all()
          .map((row) => row.id),
      ).toEqual(["c", "d"]);
      expect(
        check
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sessions_expires_at'",
          )
          .get()?.name,
      ).toBe("sessions_expires_at");
      check.close();
    } finally {
      now.mockRestore();
      store.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("sqlite: learns the earliest expiry at open and sweeps when it becomes due", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sweep-")),
      path = join(dir, "sessions.db"),
      first = createSqliteSessionStore<Data>({ path }),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await first.set("a", { userId: "7" }, { ttlSeconds: 1 });
      await first.set("b", { userId: "8" }, { ttlSeconds: 10 });
      first.close();
      const store = createSqliteSessionStore<Data>({ path });
      now.mockReturnValue(3000);
      await store.set("c", { userId: "9" }, { ttlSeconds: 3600 });
      const check = new DatabaseSync(path);
      expect(
        check
          .prepare("SELECT id FROM sessions ORDER BY id")
          .all()
          .map((row) => row.id),
      ).toEqual(["b", "c"]);
      check.close();
      store.close();
    } finally {
      now.mockRestore();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("d1: learns the earliest expiry on first use and sweeps when it becomes due", async () => {
    const compat = createD1Compat(),
      first = createD1SessionStore<Data>(compat.db),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await first.set("a", { userId: "7" }, { ttlSeconds: 1 });
      await first.set("b", { userId: "8" }, { ttlSeconds: 10 });
      const store = createD1SessionStore<Data>(compat.db);
      now.mockReturnValue(3000);
      await store.set("c", { userId: "9" }, { ttlSeconds: 3600 });
      expect(
        compat.raw
          .prepare("SELECT id FROM sessions ORDER BY id")
          .all()
          .map((row) => row.id),
      ).toEqual(["b", "c"]);
      now.mockReturnValue(12_000);
      await store.set("d", { userId: "10" }, { ttlSeconds: 3600 });
      expect(
        compat.raw
          .prepare("SELECT id FROM sessions ORDER BY id")
          .all()
          .map((row) => row.id),
      ).toEqual(["c", "d"]);
      expect(
        compat.raw
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sessions_expires_at'",
          )
          .get()?.name,
      ).toBe("sessions_expires_at");
    } finally {
      now.mockRestore();
      compat.close();
    }
  });
});
