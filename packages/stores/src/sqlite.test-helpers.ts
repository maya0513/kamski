import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createSqlitePageCacheStore,
  createSqliteSessionStore,
  type SqliteDriver,
  type SqlitePageCacheStore,
  type SqliteSessionStore,
} from "./sqlite.ts";

export interface TempStore<T> {
  cleanup(): void;
  path: string;
  store: T;
}

function tempStore<T extends { close(): void }>(
  prefix: string,
  fileName: string,
  create: (path: string) => T,
): TempStore<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix)),
    path = join(dir, fileName),
    store = create(path);
  return {
    cleanup: (): void => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    path,
    store,
  };
}

export function tempSessionStore<T>(): TempStore<SqliteSessionStore<T>> {
  return tempStore("kamski-sqlite-", "sessions.db", (path) =>
    createSqliteSessionStore<T>({ path }),
  );
}

export function tempPageCacheStore(): TempStore<SqlitePageCacheStore> {
  return tempStore("kamski-page-cache-", "cache.db", (path) =>
    createSqlitePageCacheStore({ path }),
  );
}

export function recordingDriver(
  current: number | undefined,
  failSelect = false,
): { driver: SqliteDriver; execs: string[] } {
  const execs: string[] = [];
  return {
    driver: {
      scope: "process",
      close: (): void => {},
      exec: (sql: string): void => {
        execs.push(sql);
      },
      prepare: (_sql: string) => ({
        all: (): Record<string, unknown>[] => [],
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

export function journalMode(path: string): unknown {
  const db = new DatabaseSync(path);
  try {
    return db.prepare("PRAGMA journal_mode").get()?.journal_mode;
  } finally {
    db.close();
  }
}

export async function lockDatabase(path: string, dir: string, insertSeed: boolean): Promise<void> {
  const ready = join(dir, "locked"),
    script = join(dir, "lock.mjs");
  writeFileSync(
    script,
    [
      'import { writeFileSync } from "node:fs";',
      'import { DatabaseSync } from "node:sqlite";',
      "const db = new DatabaseSync(process.argv[2]);",
      'db.exec("BEGIN IMMEDIATE");',
      ...(insertSeed ? ['db.exec("INSERT INTO seed VALUES (1)");'] : []),
      'writeFileSync(process.argv[3], "locked");',
      "setTimeout(() => {",
      '  db.exec("COMMIT");',
      "  db.close();",
      "}, 300);",
      "",
    ].join("\n"),
  );
  const child = spawn(process.execPath, [script, path, ready], { stdio: "ignore" }),
    exited = new Promise<void>((resolvePromise) => {
      child.once("exit", () => {
        resolvePromise();
      });
    });
  while (!existsSync(ready)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
  return exited;
}
