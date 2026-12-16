export type CsvValue = string | number | bigint | boolean | Date | null | undefined;

export interface CsvColumn<Row> {
  readonly name: string;
  value(row: Row): CsvValue;
}

export interface CsvOptions {
  filename?: string;
}

const csvOutputBrand: unique symbol = Symbol("kamski.core.csvOutput");

export interface CsvOutput<Row = unknown> {
  readonly [csvOutputBrand]: true;
  readonly columns: readonly CsvColumn<Row>[];
  readonly contentType: "text/csv; charset=utf-8";
  readonly filename: string | undefined;
}

export function csv<Row>(
  columns: readonly CsvColumn<Row>[],
  options: CsvOptions = {},
): CsvOutput<Row> {
  if (!Array.isArray(columns)) {
    throw new TypeError("csv columns must declare the column names and value extractors");
  }
  if (columns.length === 0) {
    throw new Error("csv columns must declare at least one column");
  }
  const names = new Set<string>();
  for (const declared of columns) {
    const column: unknown = declared;
    if (typeof column !== "object" || column === null) {
      throw new TypeError("csv columns must declare a name and a value extractor for each column");
    }
    if (typeof declared.name !== "string") {
      throw new TypeError("csv column name must be a non-empty string");
    }
    if (declared.name === "") {
      throw new Error("csv column name must be a non-empty string");
    }
    if (names.has(declared.name)) {
      throw new Error(`csv columns repeat the column name: ${declared.name}`);
    }
    names.add(declared.name);
    if (typeof declared.value !== "function") {
      throw new TypeError(
        `csv column "${declared.name}" must declare a value extractor function of the row`,
      );
    }
  }
  const { filename } = options;
  if (filename !== undefined) {
    if (typeof filename !== "string") {
      throw new TypeError("csv filename must be a non-empty file name");
    }
    if (filename === "" || /["\r\n/\\]/u.test(filename)) {
      throw new Error(
        `csv filename must be a plain file name without quotes, slashes, or line breaks: ${JSON.stringify(filename)}`,
      );
    }
  }
  return Object.freeze({
    [csvOutputBrand]: true as const,
    columns: Object.freeze(
      columns.map((column) =>
        Object.freeze({ name: column.name, value: (row: Row) => column.value(row) }),
      ),
    ),
    contentType: "text/csv; charset=utf-8" as const,
    filename,
  });
}

export function isCsvOutput(value: unknown): value is CsvOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [csvOutputBrand]?: unknown })[csvOutputBrand] === true
  );
}

function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`csv value must be a finite number: ${value}`);
    }
    return String(value);
  }
  if (typeof value === "bigint") {
    return String(value);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TypeError("csv value must be a valid date");
    }
    return value.toISOString();
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value !== "string") {
    throw new TypeError(
      "csv value must be a string, number, bigint, boolean, date, null, or undefined",
    );
  }
  const neutralized = /^\s*[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return /[",\n\r]/u.test(neutralized) ? `"${neutralized.replaceAll('"', '""')}"` : neutralized;
}

function csvHeader<Row>(output: CsvOutput<Row>): string {
  return output.columns.map((column) => csvCell(column.name)).join(",");
}

function csvRow<Row>(output: CsvOutput<Row>, row: Row): string {
  return output.columns.map((column) => csvCell(column.value(row))).join(",");
}

export function serializeCsv<Row>(output: CsvOutput<Row>, rows: Iterable<Row>): string {
  const lines = [csvHeader(output)];
  for (const row of rows) {
    lines.push(csvRow(output, row));
  }
  return `${lines.join("\n")}\n`;
}

export async function* serializeCsvChunks<Row>(
  output: CsvOutput<Row>,
  rows: AsyncIterable<Row>,
): AsyncIterable<string> {
  yield `${csvHeader(output)}\n`;
  for await (const row of rows) {
    yield `${csvRow(output, row)}\n`;
  }
}

export function csvContentDisposition(filename: string): string {
  if (/^[\u0020-\u007E]+$/u.test(filename)) {
    return `attachment; filename="${filename}"`;
  }
  const fallback = filename.replaceAll(/[^\u0020-\u007E]/gu, "_");
  const encoded = encodeURIComponent(filename)
    .replaceAll("'", "%27")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("*", "%2A");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
