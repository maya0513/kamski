const CSV_BRAND = Symbol.for("kamski.csvOutput");

export type CsvValue = string | number | bigint | boolean | Date | null | undefined;

export interface CsvColumn<Row> {
  name: string;
  value(row: Row): CsvValue;
}

export interface CsvOptions {
  filename?: string;
}

export interface CsvOutput<Row = unknown> {
  readonly [CSV_BRAND]: true;
  readonly columns: readonly CsvColumn<Row>[];
  readonly contentType: "text/csv; charset=utf-8";
  readonly filename?: string;
}

function isExtractor(value: unknown): value is (row: never) => CsvValue {
  return typeof value === "function";
}

export function csv<Row>(columns: readonly CsvColumn<Row>[], options?: CsvOptions): CsvOutput<Row> {
  if (!Array.isArray(columns)) {
    throw new TypeError("csv columns must declare the column names and value extractors");
  }
  if (columns.length === 0) {
    throw new Error("csv must declare at least one column");
  }
  const seen = new Set<string>();
  const declared = columns.map((column) => {
    const candidate: unknown = column;
    if (typeof candidate !== "object" || candidate === null) {
      throw new Error("csv columns must declare a name and a value extractor for each column");
    }
    const name: unknown = Reflect.get(candidate, "name");
    if (typeof name !== "string" || name === "") {
      throw new TypeError("csv column name must be a non-empty string");
    }
    if (seen.has(name)) {
      throw new Error(`csv columns must not repeat the column name: ${name}`);
    }
    seen.add(name);
    const value: unknown = Reflect.get(candidate, "value");
    if (!isExtractor(value)) {
      throw new TypeError(`csv column "${name}" must declare a value extractor function`);
    }
    return Object.freeze({ name, value });
  });
  const filename = options?.filename;
  if (filename !== undefined) {
    if (typeof filename !== "string") {
      throw new TypeError("csv filename must be a non-empty file name");
    }
    if (filename === "" || filename.includes("/") || filename.includes("\\")) {
      throw new Error("csv filename must be a plain file name");
    }
  }
  return Object.freeze({
    [CSV_BRAND]: true as const,
    columns: Object.freeze(declared),
    contentType: "text/csv; charset=utf-8" as const,
    ...(filename === undefined ? {} : { filename }),
  });
}

export function isCsvOutput(value: unknown): value is CsvOutput {
  return typeof value === "object" && value !== null && Reflect.get(value, CSV_BRAND) === true;
}

function cellText(value: CsvValue): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return /^[\s\t\r]*[=+\-@]/u.test(value) ? `'${value}` : value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("csv number value must be a finite number");
    }
    return String(value);
  }
  if (typeof value === "bigint" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TypeError("csv date value must be a valid date");
    }
    return value.toISOString();
  }
  throw new TypeError(
    "csv value must be a string, number, bigint, boolean, date, null, or undefined",
  );
}

function escapeCell(text: string): string {
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function headerLine<Row>(output: CsvOutput<Row>): string {
  return `${output.columns.map((column) => escapeCell(cellText(column.name))).join(",")}\n`;
}

function rowLine<Row>(output: CsvOutput<Row>, row: Row): string {
  return `${output.columns.map((column) => escapeCell(cellText(column.value(row)))).join(",")}\n`;
}

export function serializeCsv<Row>(output: CsvOutput<Row>, rows: Iterable<Row>): string {
  let text = headerLine(output);
  for (const row of rows) {
    text += rowLine(output, row);
  }
  return text;
}

export async function* serializeCsvChunks<Row>(
  output: CsvOutput<Row>,
  rows: AsyncIterable<Row>,
): AsyncGenerator<string, void, void> {
  yield headerLine(output);
  for await (const row of rows) {
    yield rowLine(output, row);
  }
}

export function csvContentDisposition(filename: string): string {
  if (/^[\u0020-\u007E]*$/u.test(filename) && !filename.includes('"')) {
    return `attachment; filename="${filename}"`;
  }
  const fallback = filename.replaceAll(/[^\u0020-\u007E"]/gu, "_").replaceAll('"', "_");
  const encoded = encodeURIComponent(filename)
    .replaceAll("'", "%27")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("*", "%2A");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
