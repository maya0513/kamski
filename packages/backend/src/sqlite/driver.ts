import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type SqliteParam = string | number | null;

export interface SqliteStatement {
  get(...params: SqliteParam[]): Record<string, unknown> | undefined;
  run(...params: SqliteParam[]): void;
}

export interface SqliteDriver {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

export function openSqliteDriver(path: string): SqliteDriver {
  if (path !== ":memory:" && !path.startsWith("file:")) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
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
        run: (...params: SqliteParam[]): void => {
          statement.run(...params);
        },
      };
    },
  };
}
