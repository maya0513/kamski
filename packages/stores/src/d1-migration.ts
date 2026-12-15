import type { D1DatabaseLike } from "@kamski-js/core";
import type { ExpiryTracker } from "./expiry-tracker.ts";
import {
  checkSchemaVersion,
  SCHEMA_VERSION_SELECT_SQL,
  SCHEMA_VERSION_UPSERT_SQL,
  SCHEMA_VERSIONS_CREATE_SQL,
} from "./schema-version.ts";

export async function migrateD1Schema(
  db: D1DatabaseLike,
  name: string,
  migrations: readonly (readonly string[])[],
): Promise<void> {
  await db.prepare(SCHEMA_VERSIONS_CREATE_SQL).run();
  const readCurrent = async (): Promise<number> => {
      const row = await db
        .prepare(SCHEMA_VERSION_SELECT_SQL)
        .bind(name)
        .first<{ version: unknown }>();
      return checkSchemaVersion({
        current: row === null ? 0 : row.version,
        kind: "d1",
        name,
        supported: migrations.length,
      });
    },
    current = await readCurrent();
  try {
    await db.batch([
      ...migrations.slice(current).flatMap((migration) => migration.map((sql) => db.prepare(sql))),
      db.prepare(SCHEMA_VERSION_UPSERT_SQL).bind(name, migrations.length),
    ]);
  } catch (error) {
    if ((await readCurrent()) < migrations.length) {
      throw error;
    }
  }
}

export function createD1SchemaGate(args: {
  db: D1DatabaseLike;
  name: string;
  migrations: readonly (readonly string[])[];
  earliestSql: string;
  tracker: ExpiryTracker;
  afterMigrate?(): Promise<void>;
}): () => Promise<void> {
  let ready: Promise<void> | null = null;
  return async (): Promise<void> => {
    ready ??= (async (): Promise<void> => {
      await migrateD1Schema(args.db, args.name, args.migrations);
      await args.afterMigrate?.();
      const row = await args.db.prepare(args.earliestSql).first<{ earliest: unknown }>();
      args.tracker.reset(row?.earliest);
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    await ready;
  };
}
