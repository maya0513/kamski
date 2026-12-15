import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type SqliteParam = string | number | null;

export interface SqliteStatement {
  get(...params: SqliteParam[]): Record<string, unknown> | undefined;
  run(...params: SqliteParam[]): number;
}

export interface SqliteDriver {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transact(work: () => void): void;
}

const BUSY_TIMEOUT_MS = 5000;

export function enableWalMode(db: DatabaseSync, timeoutMs: number = BUSY_TIMEOUT_MS): void {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      db.prepare("PRAGMA journal_mode = WAL").get();
      return;
    } catch (error) {
      const locked = error instanceof Error && error.message.includes("database is locked");
      if (!locked || Date.now() >= deadline) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

export function openSqliteDriver(path: string): SqliteDriver {
  if (path !== ":memory:" && !path.startsWith("file:")) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    enableWalMode(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    close: (): void => {
      db.close();
    },
    exec: (sql: string): void => {
      db.exec(sql);
    },
    prepare: (sql: string): SqliteStatement => {
      const statement = db.prepare(sql);
      return {
        get: (...params: SqliteParam[]): Record<string, unknown> | undefined =>
          statement.get(...params),
        run: (...params: SqliteParam[]): number => Number(statement.run(...params).changes),
      };
    },
    transact: (work: () => void): void => {
      db.exec("BEGIN IMMEDIATE");
      try {
        work();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
