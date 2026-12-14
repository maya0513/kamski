export type D1Value = string | number | null | ArrayBuffer;

export interface D1AllResult<T> {
  results: T[];
}

export interface D1PreparedStatementLike {
  bind(...values: D1Value[]): D1PreparedStatementLike;
  first<T>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1AllResult<T>>;
  run(): Promise<unknown>;
}

export interface D1BatchResult {
  results: Record<string, unknown>[];
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<D1BatchResult[]>;
}
