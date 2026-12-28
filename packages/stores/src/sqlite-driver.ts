import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { errorMessage } from "@kamski-js/core/internal";
import { sqliteStoreScope } from "./sqlite-scope.ts";

export interface SqliteStatement {
  all(...params: SQLInputValue[]): Record<string, unknown>[];
  get(...params: SQLInputValue[]): Record<string, unknown> | undefined;
  run(...params: SQLInputValue[]): number;
}

export interface SqliteDriver {
  readonly scope: "host" | "process";
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transact(work: () => void): void;
}

export function enableWalMode(db: DatabaseSync, timeoutMs = 5000): void {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      db.prepare("PRAGMA journal_mode = WAL").get();
      return;
    } catch (error) {
      const message = errorMessage(error);
      if (!message.includes("database is locked") || Date.now() >= deadline) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

export function createSqliteDriver(db: DatabaseSync, scope: "host" | "process"): SqliteDriver {
  const candidate: unknown = scope;
  if (candidate !== "process" && candidate !== "host") {
    const message =
      'createSqliteDriver must declare scope "process" or "host" for the database it wraps';
    if (typeof candidate !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  db.prepare("PRAGMA busy_timeout = 5000").get();
  return {
    close: (): void => {
      db.close();
    },
    exec: (sql): void => {
      db.exec(sql);
    },
    prepare: (sql): SqliteStatement => {
      const statement = db.prepare(sql);
      return {
        all: (...params) => statement.all(...params),
        get: (...params) => statement.get(...params),
        run: (...params) => Number(statement.run(...params).changes),
      };
    },
    scope,
    transact: (work): void => {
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

export function openSqliteDriver(path: string): SqliteDriver {
  const scope = sqliteStoreScope(path);
  if (scope === "host") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  try {
    enableWalMode(db);
    return createSqliteDriver(db, scope);
  } catch (error) {
    db.close();
    throw error;
  }
}
