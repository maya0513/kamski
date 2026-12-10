import { DatabaseSync } from "node:sqlite";
import type { D1DatabaseLike, D1PreparedStatementLike, D1Value } from "@kamski-js/backend";

export interface D1CompatResult<T> {
  results: T[];
  success: true;
  meta: {
    duration: number;
    rows_read: number;
    rows_written: number;
    changed_db: boolean;
    changes: number;
    last_row_id: number;
  };
}

export interface D1CompatStatement extends D1PreparedStatementLike {
  readonly sql: string;
  readonly params: readonly (string | number | null | Uint8Array)[];
  bind(...values: D1Value[]): D1CompatStatement;
  first<T>(column?: string): Promise<T | null>;
  all<T>(): Promise<D1CompatResult<T>>;
  run<T>(): Promise<D1CompatResult<T>>;
}

export interface D1CompatDatabase extends D1DatabaseLike {
  prepare(sql: string): D1CompatStatement;
  batch<T>(statements: D1CompatStatement[]): Promise<D1CompatResult<T>[]>;
}

export interface D1Compat {
  db: D1CompatDatabase;
  raw: DatabaseSync;
  close(): void;
}

type SqliteParam = string | number | null | Uint8Array;

function toSqliteParam(value: D1Value): SqliteParam {
  if (value === null || typeof value === "string" || typeof value === "number") {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  throw new TypeError(
    `D1_TYPE_ERROR: Type '${typeof value}' not supported for value '${String(value)}'`,
  );
}

function fromSqliteValue(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  return value;
}

function fromSqliteRow(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, fromSqliteValue(value)]),
  );
}

class CompatStatement implements D1CompatStatement {
  public readonly sql: string;
  public readonly params: SqliteParam[];
  private readonly raw: DatabaseSync;

  public constructor(raw: DatabaseSync, sql: string, params: SqliteParam[]) {
    this.raw = raw;
    this.sql = sql;
    this.params = params;
  }

  public bind(...values: D1Value[]): D1CompatStatement {
    return new CompatStatement(
      this.raw,
      this.sql,
      values.map((value) => toSqliteParam(value)),
    );
  }

  public async first<T>(column?: string): Promise<T | null> {
    const row = this.raw.prepare(this.sql).get(...this.params);
    if (row === undefined) {
      return null;
    }
    const converted = fromSqliteRow(row);
    if (column === undefined) {
      return converted as T;
    }
    return (converted[column] ?? null) as T | null;
  }

  public async all<T>(): Promise<D1CompatResult<T>> {
    const started = performance.now(),
      rows = this.raw.prepare(this.sql).all(...this.params);
    return {
      meta: {
        changed_db: false,
        changes: 0,
        duration: performance.now() - started,
        last_row_id: 0,
        rows_read: rows.length,
        rows_written: 0,
      },
      results: rows.map((row) => fromSqliteRow(row) as T),
      success: true,
    };
  }

  public async run<T>(): Promise<D1CompatResult<T>> {
    const started = performance.now(),
      outcome = this.raw.prepare(this.sql).run(...this.params),
      changes = Number(outcome.changes);
    return {
      meta: {
        changed_db: changes > 0,
        changes,
        duration: performance.now() - started,
        last_row_id: Number(outcome.lastInsertRowid),
        rows_read: 0,
        rows_written: changes,
      },
      results: [],
      success: true,
    };
  }
}

export function createD1Compat(path = ":memory:"): D1Compat {
  const raw = new DatabaseSync(path);
  const db: D1CompatDatabase = {
    batch: async <T>(statements: D1CompatStatement[]): Promise<D1CompatResult<T>[]> => {
      raw.exec("BEGIN");
      try {
        const results: D1CompatResult<T>[] = [];
        for (const statement of statements) {
          const compat = statement,
            started = performance.now(),
            before = raw.prepare("SELECT total_changes() AS n").get()?.n as number,
            rows = raw.prepare(compat.sql).all(...compat.params),
            after = raw.prepare("SELECT total_changes() AS n").get()?.n as number,
            changes = after - before;
          results.push({
            meta: {
              changed_db: changes > 0,
              changes,
              duration: performance.now() - started,
              last_row_id: 0,
              rows_read: rows.length,
              rows_written: changes,
            },
            results: rows.map((row) => fromSqliteRow(row) as T),
            success: true,
          });
        }
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    prepare: (sql: string): D1CompatStatement => new CompatStatement(raw, sql, []),
  };
  return {
    close: (): void => {
      raw.close();
    },
    db,
    raw,
  };
}
