import { checkSchemaVersion } from "./schema-version.ts";
import { openSqliteDriver, type SqliteDriver } from "./sqlite-driver.ts";

export type SqliteMigrations = readonly (readonly string[])[];

export function migrateSqliteSchema(
  driver: SqliteDriver,
  name: string,
  migrations: SqliteMigrations,
): void {
  driver.transact(() => {
    driver.exec(
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    );
    const row = driver
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get(name),
      current =
        row === undefined
          ? 0
          : checkSchemaVersion({
              current: row.version,
              kind: "sqlite",
              name,
              supported: migrations.length,
            });
    for (const migration of migrations.slice(current)) {
      for (const statement of migration) {
        driver.exec(statement);
      }
    }
    driver
      .prepare(
        "INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET version = MAX(version, excluded.version)",
      )
      .run(name, migrations.length);
  });
}

export function openMigratedSqliteDriver(
  path: string,
  name: string,
  migrations: SqliteMigrations,
): SqliteDriver {
  const driver = openSqliteDriver(path);
  try {
    migrateSqliteSchema(driver, name, migrations);
    return driver;
  } catch (error) {
    driver.close();
    throw error;
  }
}
