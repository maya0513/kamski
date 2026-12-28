import type { D1DatabaseLike } from "@kamski-js/core";
import { checkSchemaVersion } from "./schema-version.ts";

export type D1Migrations = readonly (readonly string[])[];

const CREATE_VERSIONS =
  "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)";

async function readVersion(db: D1DatabaseLike, name: string): Promise<unknown> {
  const row = await db
    .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
    .bind(name)
    .first<{ version: unknown }>();
  return row?.version;
}

export async function migrateD1Schema(
  db: D1DatabaseLike,
  name: string,
  migrations: D1Migrations,
): Promise<void> {
  await db.prepare(CREATE_VERSIONS).run();
  const stored = await readVersion(db, name),
    current =
      stored === undefined
        ? 0
        : checkSchemaVersion({
            current: stored,
            kind: "d1",
            name,
            supported: migrations.length,
          });
  if (current >= migrations.length) {
    return;
  }
  const statements = migrations
    .slice(current)
    .flat()
    .map((sql) => db.prepare(sql));
  statements.push(
    db
      .prepare(
        "INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET version = MAX(version, excluded.version)",
      )
      .bind(name, migrations.length),
  );
  try {
    await db.batch(statements);
  } catch (error) {
    const version = await readVersion(db, name);
    if (typeof version === "number" && version >= migrations.length) {
      return;
    }
    throw error;
  }
}

export function createD1SchemaGate(
  db: D1DatabaseLike,
  name: string,
  options: {
    afterMigrate?(): Promise<void>;
    migrations: D1Migrations;
  },
): () => Promise<void> {
  let pending = Promise.resolve(),
    started = false;
  return async () => {
    if (!started) {
      started = true;
      pending = migrateD1Schema(db, name, options.migrations)
        .then(async () => {
          await options.afterMigrate?.();
        })
        .catch((error: unknown) => {
          started = false;
          throw error;
        });
    }
    await pending;
  };
}
