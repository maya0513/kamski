import type { D1DatabaseLike } from "@kamski-js/core";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";
import {
  decodeSessionRow,
  sessionExpiresAt,
  SESSION_EARLIEST_SQL,
  SESSION_MIGRATIONS,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
  SESSION_SELECT_SQL,
  SESSION_UPSERT_SQL,
  SESSION_DELETE_SQL,
  SESSION_DELETE_EXPIRED_SQL,
  SESSION_SWEEP_SQL,
} from "./session-store.ts";

export function createD1SessionStore<T>(
  db: D1DatabaseLike,
  options?: { encryption?: StoreEncryption | undefined },
): SessionStore<T> {
  const codec = createStoreValueCodec(options?.encryption, "session");
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: SESSION_EARLIEST_SQL,
    migrations: SESSION_MIGRATIONS,
    name: "sessions",
    tracker,
  });
  const remove = async (id: string): Promise<void> => {
    await db.prepare(SESSION_DELETE_SQL).bind(id).run();
  };
  return {
    delete: async (id: string): Promise<void> => {
      await ensureSchema();
      await remove(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      await ensureSchema();
      const row = await db
        .prepare(SESSION_SELECT_SQL)
        .bind(id)
        .first<{ data: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const decoded = typeof row.data === "string" ? await codec.decode(row.data, id) : undefined;
      const entry = decodeSessionRow<T>(decoded, row.expires_at);
      if (entry === undefined) {
        await remove(id);
      }
      return entry;
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      await ensureSchema();
      const now = Date.now(),
        expiresAt = sessionExpiresAt(now, setOptions),
        encoded = await codec.encode(JSON.stringify(data), id),
        upsert = db.prepare(SESSION_UPSERT_SQL).bind(id, encoded, expiresAt ?? null);
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db.prepare(SESSION_SWEEP_SQL).bind(now),
          upsert,
          db.prepare(SESSION_EARLIEST_SQL),
        ]);
        tracker.reset(earliestFromD1Batch(results));
      } else {
        await db.batch([upsert]);
        tracker.observe(expiresAt);
      }
    },
    updateIfPresent: async (
      id: string,
      data: T,
      setOptions?: SessionStoreSetOptions,
    ): Promise<boolean> => {
      await ensureSchema();
      const now = Date.now(),
        expiresAt = sessionExpiresAt(now, setOptions),
        encoded = await codec.encode(JSON.stringify(data), id),
        results = await db.batch([
          db
            .prepare(
              "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
            )
            .bind(encoded, expiresAt ?? null, id, now),
          db.prepare(SESSION_DELETE_EXPIRED_SQL).bind(id, now),
        ]);
      if (results[0] === undefined || results[0].results.length === 0) {
        return false;
      }
      tracker.observe(expiresAt);
      return true;
    },
  };
}
