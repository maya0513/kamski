import type { D1DatabaseLike } from "@kamski-js/core";
import { earliestFromD1Batch, ExpiryTracker } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
import {
  decodeSessionRow,
  SESSION_EARLIEST_SQL,
  SESSION_MIGRATIONS,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "./session-store.ts";

export function createD1SessionStore<T>(db: D1DatabaseLike): SessionStore<T> {
  const tracker = new ExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: SESSION_EARLIEST_SQL,
    migrations: SESSION_MIGRATIONS,
    name: "sessions",
    tracker,
  });
  const remove = async (id: string): Promise<void> => {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  };
  return {
    delete: async (id: string): Promise<void> => {
      await ensureSchema();
      await remove(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      await ensureSchema();
      const row = await db
        .prepare("SELECT data, expires_at FROM sessions WHERE id = ?")
        .bind(id)
        .first<{ data: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const entry = decodeSessionRow<T>(row.data, row.expires_at);
      if (entry === undefined) {
        await remove(id);
      }
      return entry;
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      await ensureSchema();
      const now = Date.now(),
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000,
        upsert = db
          .prepare(
            "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
          )
          .bind(id, JSON.stringify(data), expiresAt ?? null);
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db
            .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?")
            .bind(now),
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
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000,
        results = await db.batch([
          db
            .prepare(
              "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
            )
            .bind(JSON.stringify(data), expiresAt ?? null, id, now),
          db
            .prepare(
              "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?",
            )
            .bind(id, now),
        ]);
      if (results[0] === undefined || results[0].results.length === 0) {
        return false;
      }
      tracker.observe(expiresAt);
      return true;
    },
  };
}
