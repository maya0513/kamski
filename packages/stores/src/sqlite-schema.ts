import {
  checkSchemaVersion,
  SCHEMA_VERSION_SELECT_SQL,
  SCHEMA_VERSION_UPSERT_SQL,
  SCHEMA_VERSIONS_CREATE_SQL,
} from "./schema-version.ts";
import { openSqliteDriver, type SqliteDriver } from "./sqlite-driver.ts";

export function migrateSqliteSchema(
  driver: SqliteDriver,
  name: string,
  migrations: readonly (readonly string[])[],
): void {
  driver.transact(() => {
    driver.exec(SCHEMA_VERSIONS_CREATE_SQL);
    const row = driver.prepare(SCHEMA_VERSION_SELECT_SQL).get(name),
      current = checkSchemaVersion({
        current: row === undefined ? 0 : row.version,
        kind: "sqlite",
        name,
        supported: migrations.length,
      });
    for (const migration of migrations.slice(current)) {
      for (const statement of migration) {
        driver.exec(statement);
      }
    }
    driver.prepare(SCHEMA_VERSION_UPSERT_SQL).run(name, migrations.length);
  });
}

export function openMigratedSqliteDriver(
  path: string,
  name: string,
  migrations: readonly (readonly string[])[],
): SqliteDriver {
  const driver = openSqliteDriver(path);
  try {
    migrateSqliteSchema(driver, name, migrations);
  } catch (error) {
    driver.close();
    throw error;
  }
  return driver;
}
