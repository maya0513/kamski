import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSqlitePageCacheStore,
  createSqliteSessionStore,
  type SqliteDriver,
  type SqlitePageCacheStore,
  type SqliteSessionStore,
} from "../src/sqlite.ts";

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
