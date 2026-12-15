export const SCHEMA_VERSIONS_CREATE_SQL =
  "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)";

export const SCHEMA_VERSION_SELECT_SQL =
  "SELECT version FROM kamski_schema_versions WHERE name = ?";

export const SCHEMA_VERSION_UPSERT_SQL =
  "INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET version = excluded.version WHERE kamski_schema_versions.version < excluded.version";

export function checkSchemaVersion(args: {
  kind: "d1" | "sqlite";
  name: string;
  current: unknown;
  supported: number;
}): number {
  const { kind, name, current, supported } = args;
  if (typeof current !== "number" || !Number.isInteger(current) || current < 0) {
    throw new Error(
      `kamski ${kind} schema "${name}" version must be a non-negative integer: the stored version row does not hold one`,
    );
  }
  if (current > supported) {
    throw new Error(
      `kamski ${kind} schema "${name}" is at version ${current}, newer than the supported version ${supported}: upgrade kamski to read this schema`,
    );
  }
  return current;
}
