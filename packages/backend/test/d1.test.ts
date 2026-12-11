import { describe, expect, it } from "vite-plus/test";
import { createD1SessionStore, type D1DatabaseLike } from "../src/index.ts";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";
import {
  describeSessionStoreContract,
  type SessionStoreContractData,
} from "./session-store-contract.ts";

interface Data {
  userId: string;
}

function storedIds(compat: D1Compat): string[] {
  return compat.raw
    .prepare("SELECT id FROM sessions ORDER BY id")
    .all()
    .map((row) => row.id as string);
}

describeSessionStoreContract("createD1SessionStore", () => {
  const compat = createD1Compat();
  return {
    cleanup: () => {
      compat.close();
    },
    store: createD1SessionStore<SessionStoreContractData>(compat.db),
  };
});

describe("createD1SessionStore persistence", () => {
  it("persists values across store instances on the same database", async () => {
    const compat = createD1Compat(),
      first = createD1SessionStore<Data>(compat.db);
    await first.set("a", { userId: "7" });
    const second = createD1SessionStore<Data>(compat.db);
    await expect(second.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });

  it("returns a fresh object on every get", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("a", { userId: "7" });
    const first = await store.get("a");
    if (first !== undefined) {
      first.data.userId = "mutated";
    }
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });
});

describe("createD1SessionStore expiry", () => {
  it("sweeps expired rows when a new value is set", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("a", { userId: "7" }, { ttlSeconds: 0 });
    await store.set("b", { userId: "9" });
    expect(storedIds(compat)).toEqual(["b"]);
    compat.close();
  });

  it("stores no expiry when no ttl is configured", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("a", { userId: "7" });
    expect(
      compat.raw.prepare("SELECT expires_at FROM sessions WHERE id = ?").get("a")?.expires_at,
    ).toBeNull();
    compat.close();
  });

  it("treats rows it cannot read as missing and removes them", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("blob", new Uint8Array([0, 1, 2]));
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("broken", "{not json");
    await expect(store.get("blob")).resolves.toBeUndefined();
    await expect(store.get("broken")).resolves.toBeUndefined();
    expect(storedIds(compat)).toEqual(["seed"]);
    compat.close();
  });

  it("keeps a row whose stored expiry is not a number, reporting no expiry", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("a", JSON.stringify({ userId: "7" }), "soon");
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });
});

describe("createD1SessionStore schema versioning", () => {
  it("records the schema version on first use, not on creation", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    expect(
      compat.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
        .get(),
    ).toBeUndefined();
    await store.set("a", { userId: "7" });
    expect(
      compat.raw
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get("sessions")?.version,
    ).toBe(2);
    compat.close();
  });

  it("migrates an unversioned database and keeps its rows", async () => {
    const compat = createD1Compat();
    compat.raw.exec(
      "CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
    );
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("a", JSON.stringify({ userId: "7" }));
    const store = createD1SessionStore<Data>(compat.db);
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    expect(
      compat.raw
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get("sessions")?.version,
    ).toBe(2);
    compat.close();
  });

  it("refuses a database whose schema version is newer than supported", async () => {
    const compat = createD1Compat(),
      first = createD1SessionStore<Data>(compat.db);
    await first.set("a", { userId: "7" });
    compat.raw
      .prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?")
      .run("sessions");
    const store = createD1SessionStore<Data>(compat.db);
    await expect(store.get("a")).rejects.toThrow(
      'kamski d1 schema "sessions" is at version 99, newer than the supported version 2',
    );
    compat.close();
  });

  it("refuses unreadable schema versions", async () => {
    const compat = createD1Compat(),
      first = createD1SessionStore<Data>(compat.db);
    await first.set("a", { userId: "7" });
    const expectUnreadable = async (version: string | number): Promise<void> => {
      compat.raw
        .prepare("UPDATE kamski_schema_versions SET version = ? WHERE name = ?")
        .run(version, "sessions");
      const store = createD1SessionStore<Data>(compat.db);
      await expect(store.get("a")).rejects.toThrow(
        `kamski d1 schema "sessions" has an unreadable version: ${String(version)}`,
      );
    };
    await expectUnreadable("one");
    await expectUnreadable(-1);
    await expectUnreadable(1.5);
    compat.close();
  });

  it("rejects the first operation and retries migration on the next one", async () => {
    const compat = createD1Compat();
    compat.raw.exec("CREATE TABLE kamski_schema_versions (label TEXT)");
    const store = createD1SessionStore<Data>(compat.db);
    await expect(store.get("a")).rejects.toThrow();
    compat.raw.exec("DROP TABLE kamski_schema_versions");
    await store.set("a", { userId: "7" });
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });
});

describe("createD1SessionStore failures", () => {
  it("rolls back the sweep when the upsert in the same batch fails", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>(compat.db);
    await store.set("expired", { userId: "7" }, { ttlSeconds: 0 });
    compat.raw.exec(
      "CREATE TRIGGER refuse_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    await expect(store.set("b", { userId: "9" })).rejects.toThrow("refused");
    expect(storedIds(compat)).toEqual(["expired"]);
    compat.close();
  });
});

interface GatedDb {
  db: D1DatabaseLike;
  release(): void;
}

function gatedDb(inner: D1DatabaseLike): GatedDb {
  const releases: (() => void)[] = [],
    unwrapped = new WeakMap<object, D1DatabaseLike["prepare"] extends never ? never : object>(),
    wait = async (): Promise<void> =>
      new Promise<void>((resolvePromise) => {
        releases.push(resolvePromise);
      }),
    wrap = (statement: ReturnType<D1DatabaseLike["prepare"]>) => {
      const wrapped = {
        bind: (...values: Parameters<typeof statement.bind>) => wrap(statement.bind(...values)),
        first: async <T>() => statement.first<T>(),
        run: async () => {
          await wait();
          return statement.run();
        },
      };
      unwrapped.set(wrapped, statement);
      return wrapped;
    };
  return {
    db: {
      batch: async (statements) => {
        await wait();
        return inner.batch(
          statements.map(
            (statement) =>
              (unwrapped.get(statement) ?? statement) as ReturnType<D1DatabaseLike["prepare"]>,
          ),
        );
      },
      prepare: (sql: string) => wrap(inner.prepare(sql)),
    },
    release: (): void => {
      releases.shift()?.();
    },
  };
}

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(() => {
    settled = true;
  });
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 0);
  });
  expect(settled).toBe(false);
}

async function drain<T>(gated: GatedDb, promise: Promise<T>): Promise<T> {
  const state = { settled: false },
    observed = promise.then((value) => {
      state.settled = true;
      return value;
    }),
    pump = async (): Promise<T> => {
      gated.release();
      await new Promise<void>((resolvePromise) => {
        setTimeout(resolvePromise, 0);
      });
      return state.settled ? observed : pump();
    };
  return pump();
}

describe("createD1SessionStore awaiting d1 operations", () => {
  it("does not settle set or delete until d1 settles", async () => {
    const compat = createD1Compat(),
      gated = gatedDb(compat.db),
      store = createD1SessionStore<Data>(gated.db),
      priming = store.set("seed", { userId: "0" });
    await expectPending(priming);
    await drain(gated, priming);
    const setting = store.set("a", { userId: "7" });
    await expectPending(setting);
    await drain(gated, setting);
    const deleting = store.delete("a");
    await expectPending(deleting);
    await drain(gated, deleting);
    expect(storedIds(compat)).toEqual(["seed"]);
    compat.close();
  });

  it("does not settle cleanup of an unreadable row until d1 settles", async () => {
    const compat = createD1Compat(),
      plain = createD1SessionStore<Data>(compat.db);
    await plain.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("a", "{not json");
    const gated = gatedDb(compat.db),
      store = createD1SessionStore<Data>(gated.db),
      getting = store.get("a");
    await expectPending(getting);
    await expect(drain(gated, getting)).resolves.toBeUndefined();
    expect(storedIds(compat)).toEqual(["seed"]);
    compat.close();
  });
});

describe("createD1Compat", () => {
  it("binds immutably and reads rows, columns, and result sets", async () => {
    const compat = createD1Compat();
    await compat.db.prepare("CREATE TABLE t (id TEXT, n INTEGER)").run();
    const insert = compat.db.prepare("INSERT INTO t (id, n) VALUES (?, ?)");
    await insert.bind("a", 1).run();
    await insert.bind("b", 2).run();
    await expect(
      compat.db.prepare("SELECT id, n FROM t WHERE id = ?").bind("a").first(),
    ).resolves.toEqual({ id: "a", n: 1 });
    await expect(
      compat.db.prepare("SELECT n FROM t WHERE id = ?").bind("b").first("n"),
    ).resolves.toBe(2);
    await expect(
      compat.db.prepare("SELECT n FROM t WHERE id = ?").bind("missing").first(),
    ).resolves.toBeNull();
    const all = await compat.db.prepare("SELECT id FROM t ORDER BY id").all<{ id: string }>();
    expect(all.results).toEqual([{ id: "a" }, { id: "b" }]);
    expect(all.success).toBe(true);
    compat.close();
  });

  it("rolls back the whole batch when one statement fails", async () => {
    const compat = createD1Compat();
    await compat.db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await expect(
      compat.db.batch([
        compat.db.prepare("INSERT INTO t (id) VALUES (?)").bind("a"),
        compat.db.prepare("INSERT INTO t (id) VALUES (?)").bind("a"),
      ]),
    ).rejects.toThrow();
    await expect(compat.db.prepare("SELECT id FROM t").all()).resolves.toMatchObject({
      results: [],
    });
    compat.close();
  });

  it("rejects values d1 cannot bind and round-trips blobs as ArrayBuffer", async () => {
    const compat = createD1Compat();
    await compat.db.prepare("CREATE TABLE t (data BLOB)").run();
    expect(() => compat.db.prepare("INSERT INTO t (data) VALUES (?)").bind(true as never)).toThrow(
      "D1_TYPE_ERROR",
    );
    await compat.db
      .prepare("INSERT INTO t (data) VALUES (?)")
      .bind(new Uint8Array([1, 2, 3]).buffer)
      .run();
    const row = await compat.db.prepare("SELECT data FROM t").first<{ data: unknown }>();
    expect(row?.data).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(row?.data as ArrayBuffer)]).toEqual([1, 2, 3]);
    compat.close();
  });
});
