import { describe, expect, it } from "vite-plus/test";
import type { SqliteDriver } from "../src/sqlite/driver.ts";
import { migrateSqliteSchema } from "../src/sqlite/schema.ts";

function recordingDriver(
  current: number | undefined,
  failSelect = false,
): { driver: SqliteDriver; execs: string[] } {
  const execs: string[] = [];
  return {
    driver: {
      close: (): void => {},
      exec: (sql: string): void => {
        execs.push(sql);
      },
      prepare: (_sql: string) => ({
        get: (): Record<string, unknown> | undefined => {
          if (failSelect) {
            throw new Error("select failed");
          }
          return current === undefined ? undefined : { version: current };
        },
        run: (): number => 0,
      }),
      transact: (work: () => void): void => {
        execs.push("BEGIN IMMEDIATE");
        try {
          work();
          execs.push("COMMIT");
        } catch (error) {
          execs.push("ROLLBACK");
          throw error;
        }
      },
    },
    execs,
  };
}

describe("migrateSqliteSchema", () => {
  it("applies only migrations after the recorded version", () => {
    const { driver, execs } = recordingDriver(1);
    migrateSqliteSchema(driver, "things", [["first"], ["second-a", "second-b"]]);
    expect(execs).toEqual([
      "BEGIN IMMEDIATE",
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
      "second-a",
      "second-b",
      "COMMIT",
    ]);
  });

  it("applies every migration for a fresh database", () => {
    const { driver, execs } = recordingDriver(undefined);
    migrateSqliteSchema(driver, "things", [["first"], ["second"]]);
    expect(execs).toContain("first");
    expect(execs).toContain("second");
  });

  it("rolls back when reading the recorded version fails", () => {
    const { driver, execs } = recordingDriver(undefined, true);
    expect(() => {
      migrateSqliteSchema(driver, "things", [["first"]]);
    }).toThrow("select failed");
    expect(execs.at(-1)).toBe("ROLLBACK");
  });
});
