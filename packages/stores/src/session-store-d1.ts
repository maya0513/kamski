import type { D1DatabaseLike } from "@kamski-js/core";
import { createD1SchemaGate } from "./d1-migration.ts";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { sessionEntryAfterSet, type SessionEntry } from "./session-entry.ts";
import type { SessionStore } from "./session-store.ts";
import { SESSION_MIGRATIONS } from "./session-store-sqlite.ts";
import { createStoreValueCodec, type StoreEncryptionDeclaration } from "./store-encryption.ts";

export function createD1SessionStore<T>(
  db: D1DatabaseLike,
  options: { encryption?: StoreEncryptionDeclaration } = {},
): SessionStore<T> {
  const codec = createStoreValueCodec(options.encryption, "session"),
    tracker = createExpiryTracker(),
    ensure = createD1SchemaGate(db, "sessions", {
      afterMigrate: async () => {
        const row = await db
          .prepare("SELECT MIN(expires_at) AS earliest FROM sessions")
          .first<{ earliest: unknown }>();
        tracker.reset(row?.earliest);
      },
      migrations: SESSION_MIGRATIONS,
    });
  const remove = async (id: string): Promise<void> => {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  };
  return {
    delete: async (id): Promise<void> => {
      await ensure();
      await remove(id);
    },
    get: async (id): Promise<SessionEntry<T> | undefined> => {
      await ensure();
      const row = await db
        .prepare("SELECT data, expires_at FROM sessions WHERE id = ?")
        .bind(id)
        .first<{ data: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const expiresAt =
        typeof row.expires_at === "number" && Number.isFinite(row.expires_at)
          ? row.expires_at
          : undefined;
      let entry: SessionEntry<T> | undefined;
      if ((expiresAt === undefined || expiresAt > Date.now()) && typeof row.data === "string") {
        const decoded = await codec.decode(row.data, id);
        if (decoded !== undefined) {
          try {
            entry = { data: JSON.parse(decoded) as T, expiresAt };
          } catch {
            entry = undefined;
          }
        }
      }
      if (entry === undefined) {
        await remove(id);
      }
      return entry;
    },
    scope: "shared",
    set: async (id, data, setOptions): Promise<void> => {
      await ensure();
      const now = Date.now(),
        entry = sessionEntryAfterSet(data, now, setOptions),
        stored = await codec.encode(JSON.stringify(data), id),
        due = tracker.isDue(now),
        statements = [];
      if (due) {
        statements.push(
          db
            .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?")
            .bind(now),
        );
      }
      statements.push(
        db
          .prepare(
            "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
          )
          .bind(id, stored, entry.expiresAt ?? null),
      );
      if (due) {
        statements.push(db.prepare("SELECT MIN(expires_at) AS earliest FROM sessions"));
      }
      const results = await db.batch(statements);
      if (due) {
        tracker.reset(earliestFromD1Batch(results));
      }
      tracker.observe(entry.expiresAt);
    },
    updateIfPresent: async (id, data, setOptions): Promise<boolean> => {
      await ensure();
      const now = Date.now(),
        entry = sessionEntryAfterSet(data, now, setOptions),
        stored = await codec.encode(JSON.stringify(data), id),
        results = await db.batch([
          db
            .prepare(
              "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
            )
            .bind(stored, entry.expiresAt ?? null, id, now),
        ]),
        updated = (results[0]?.results.length ?? 0) > 0;
      if (updated) {
        tracker.observe(entry.expiresAt);
      } else {
        await db
          .prepare(
            "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?",
          )
          .bind(id, now)
          .run();
      }
      return updated;
    },
  };
}
