export type D1Value = string | number | boolean | null | ArrayBuffer | ArrayBufferView;

export interface D1Result<Row = Record<string, unknown>> {
  meta?: Record<string, unknown>;
  results?: Row[];
  success?: boolean;
}

export interface D1AllResult<Row = Record<string, unknown>> {
  meta?: Record<string, unknown>;
  results: Row[];
  success?: boolean;
}

export type D1BatchResult<Row = Record<string, unknown>> = D1AllResult<Row>[];

export interface D1PreparedStatementLike {
  all<Row = Record<string, unknown>>(): Promise<D1AllResult<Row>>;
  bind(...values: D1Value[]): D1PreparedStatementLike;
  first<Row = Record<string, unknown>>(column?: string): Promise<Row | null>;
  raw?<Row = unknown[]>(): Promise<Row[]>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  batch<Row = Record<string, unknown>>(
    statements: D1PreparedStatementLike[],
  ): Promise<D1BatchResult<Row>>;
  exec?(query: string): Promise<{ count: number; duration: number }>;
  prepare(query: string): D1PreparedStatementLike;
}
