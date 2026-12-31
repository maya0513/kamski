import { describe, expect, it } from "vite-plus/test";
import type { D1DatabaseLike, D1PreparedStatementLike, D1Value } from "@kamski-js/core";
import { migrateD1Schema } from "./internal.ts";

interface FakeD1 {
  batches: string[][];
  db: D1DatabaseLike;
  runs: string[];
}

function fakeD1(options: {
  batchError?: Error;
  runError?: Error;
  versions: (number | null)[];
}): FakeD1 {
  const batches: string[][] = [];
  const runs: string[] = [];
  let versionReads = 0;
  const statement = (sql: string): D1PreparedStatementLike => ({
    all: async () => ({ results: [] }),
    bind: (..._values: D1Value[]) => statement(sql),
    first: async <T>(): Promise<T | null> => {
      const version = options.versions[Math.min(versionReads, options.versions.length - 1)];
      versionReads += 1;
      return (version === null ? null : { version }) as T | null;
    },
    run: async () => {
      runs.push(sql);
      if (options.runError !== undefined) {
        throw options.runError;
      }
      return {};
    },
  });
  const db: D1DatabaseLike = {
    batch: async (statements) => {
      batches.push(statements.map((entry) => (entry as unknown as { sql: string }).sql));
      if (options.batchError !== undefined) {
        throw options.batchError;
      }
      return statements.map(() => ({ results: [] }));
    },
    prepare: (sql: string) => {
      const prepared = statement(sql) as D1PreparedStatementLike & { sql: string };
      prepared.sql = sql;
      return prepared;
    },
  };
  return { batches, db, runs };
}

describe("migrateD1Schema", () => {
  it("applies only migrations after the recorded version", async () => {
    const { batches, db, runs } = fakeD1({ versions: [1] });
    await migrateD1Schema(db, "things", [["first"], ["second-a", "second-b"]]);
    expect(runs).toEqual([
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toContain("second-a");
    expect(batches[0]).toContain("second-b");
    expect(batches[0]).not.toContain("first");
  });

  it("applies every migration for a fresh database", async () => {
    const { batches, db } = fakeD1({ versions: [null] });
    await migrateD1Schema(db, "things", [["first"], ["second"]]);
    expect(batches[0]).toContain("first");
    expect(batches[0]).toContain("second");
  });

  it("accepts a batch failure when another writer finished the migration", async () => {
    const { db } = fakeD1({
      batchError: new Error("already exists"),
      versions: [0, 2],
    });
    await expect(migrateD1Schema(db, "things", [["first"], ["second"]])).resolves.toBeUndefined();
  });

  it("accepts a batch failure when another writer recorded a later version", async () => {
    const { db } = fakeD1({
      batchError: new Error("already exists"),
      versions: [0, 3],
    });
    await expect(migrateD1Schema(db, "things", [["first"], ["second"]])).resolves.toBeUndefined();
  });

  it("rethrows a batch failure when the version did not advance", async () => {
    const { db } = fakeD1({
      batchError: new Error("disk full"),
      versions: [0, 1],
    });
    await expect(migrateD1Schema(db, "things", [["first"], ["second"]])).rejects.toThrow(
      "disk full",
    );
  });

  it("rejects a schema newer than the supported version", async () => {
    const { db } = fakeD1({ versions: [3] });
    await expect(migrateD1Schema(db, "things", [["first"]])).rejects.toThrow(
      "newer than the supported version",
    );
  });

  it("rejects when creating the schema version table fails", async () => {
    const { batches, db } = fakeD1({
      runError: new Error("create failed"),
      versions: [null],
    });
    await expect(migrateD1Schema(db, "things", [["first"]])).rejects.toThrow("create failed");
    expect(batches).toHaveLength(0);
  });
});
