import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { createD1SessionStore } from "../src/d1.ts";
import { createMemorySessionStore, type SessionStore } from "../src/index.ts";
import { createSqliteSessionStore } from "../src/sqlite.ts";
import { createD1Compat } from "./d1-compat.ts";
interface Data {
  userId: string;
}

const T0 = 1_700_000_000_000;

interface CasHandle {
  cleanup(): void;
  store: SessionStore<Data>;
}

function describeConditionalUpdate(label: string, make: () => CasHandle): void {
  describe(label, () => {
    it("updates a present session and reports the new expiry", async () => {
      const handle = make(),
        { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(T0);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
        now.mockReturnValue(T0 + 1000);
        await expect(
          store.updateIfPresent?.("a", { userId: "8" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(true);
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "8" },
          expiresAt: T0 + 1000 + 3600 * 1000,
        });
        await expect(store.updateIfPresent?.("a", { userId: "9" })).resolves.toBe(true);
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "9" },
          expiresAt: undefined,
        });
      } finally {
        now.mockRestore();
        handle.cleanup();
      }
    });

    it("creates nothing for a missing or deleted session", async () => {
      const handle = make(),
        { store } = handle;
      try {
        await expect(store.updateIfPresent?.("missing", { userId: "7" })).resolves.toBe(false);
        await expect(store.get("missing")).resolves.toBeUndefined();
        await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
        await store.delete("a");
        await expect(
          store.updateIfPresent?.("a", { userId: "7" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(false);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        handle.cleanup();
      }
    });

    it("creates nothing for an expired session", async () => {
      const handle = make(),
        { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(T0);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 10 });
        now.mockReturnValue(T0 + 10_000);
        await expect(
          store.updateIfPresent?.("a", { userId: "7" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(false);
        now.mockReturnValue(T0);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
        handle.cleanup();
      }
    });
  });
}

describeConditionalUpdate("createMemorySessionStore updateIfPresent", () => ({
  cleanup: () => {},
  store: createMemorySessionStore<Data>(),
}));

describeConditionalUpdate("createSqliteSessionStore updateIfPresent", () => {
  const dir = mkdtempSync(join(tmpdir(), "kamski-cas-")),
    store = createSqliteSessionStore<Data>({ path: join(dir, "sessions.db") });
  return {
    cleanup: () => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    store,
  };
});

describeConditionalUpdate("createD1SessionStore updateIfPresent", () => {
  const compat = createD1Compat();
  return {
    cleanup: () => {
      compat.close();
    },
    store: createD1SessionStore<Data>(compat.db),
  };
});

describe("conditional update capability", () => {
  it("reports failure when the d1 batch returns no result rows", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>({
        batch: async (statements) =>
          statements.some(
            (statement) => "sql" in statement && String(statement.sql).includes("RETURNING"),
          )
            ? []
            : compat.db.batch(statements as never),
        prepare: (sql: string) => compat.db.prepare(sql),
      });
    await store.set("a", { userId: "7" });
    await expect(store.updateIfPresent?.("a", { userId: "8" })).resolves.toBe(false);
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });
});
