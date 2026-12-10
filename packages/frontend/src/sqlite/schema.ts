import type { SqliteDriver } from "./driver.ts";

export function migrateSqliteSchema(
  driver: SqliteDriver,
  name: string,
  migrations: readonly (readonly string[])[],
): void {
  driver.exec("BEGIN IMMEDIATE");
  try {
    driver.exec(
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    );
    const row = driver
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get(name),
      current = row === undefined ? 0 : row.version;
    if (typeof current !== "number" || !Number.isInteger(current) || current < 0) {
      throw new Error(
        `kamski sqlite schema "${name}" has an unreadable version: ${String(current)}`,
      );
    }
    if (current > migrations.length) {
      throw new Error(
        `kamski sqlite schema "${name}" is at version ${current}, newer than the supported version ${migrations.length}`,
      );
    }
    for (const migration of migrations.slice(current)) {
      for (const statement of migration) {
        driver.exec(statement);
      }
    }
    driver
      .prepare(
        "INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET version = excluded.version",
      )
      .run(name, migrations.length);
    driver.exec("COMMIT");
  } catch (error) {
    driver.exec("ROLLBACK");
    throw error;
  }
}
