import { describe, expect, it } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createD1JobDedupeStore } from "./d1.ts";
import { createSqliteJobDedupeStore } from "./sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";

describe("createD1JobDedupeStore", () => {
  it("claims atomically, retains completion, and releases on dead letter", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1JobDedupeStore(compat.db),
        record = { expiresAt: 2000, fingerprint: "fp", id: "job-1" };
      await expect(store.peek("k", 1000)).resolves.toBeNull();
      await expect(store.claim("k", record, 1000)).resolves.toEqual({ kind: "claimed" });
      await expect(store.peek("k", 1000)).resolves.toEqual(record);
      await expect(
        store.claim("k", { expiresAt: 3000, fingerprint: "fp", id: "job-2" }, 1000),
      ).resolves.toEqual({ kind: "duplicate", record });
      await store.complete("k", "other", 9000, 1000);
      await expect(store.peek("k", 2500)).resolves.toBeNull();
      await expect(
        store.claim("k", { expiresAt: 4000, fingerprint: "fp", id: "job-2" }, 2500),
      ).resolves.toEqual({ kind: "claimed" });
      await store.complete("k", "job-2", 8000, 2500);
      await expect(store.peek("k", 7000)).resolves.toMatchObject({ expiresAt: 8000, id: "job-2" });
      await store.release("k", "other");
      await expect(store.peek("k", 7000)).resolves.not.toBeNull();
      await store.release("k", "job-2");
      await expect(store.peek("k", 7000)).resolves.toBeNull();
      await store.claim("k2", { expiresAt: 9000, fingerprint: "fp", id: "job-3" }, 7000);
      await store.complete("k2", "job-3", 7000, 7000);
      await expect(store.peek("k2", 7000)).resolves.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("sweeps expired records when a claim comes due", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1JobDedupeStore(compat.db);
      await store.claim("old", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      await store.claim("new", { expiresAt: 9000, fingerprint: "fp", id: "job-2" }, 2000);
      await expect(store.peek("old", 2000)).resolves.toBeNull();
      await expect(store.peek("new", 2000)).resolves.not.toBeNull();
      await expect(
        store.claim("old", { expiresAt: 9000, fingerprint: "fp", id: "job-3" }, 2000),
      ).resolves.toEqual({ kind: "claimed" });
    } finally {
      compat.close();
    }
  });

  it("rejects invalid claim arguments", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1JobDedupeStore(compat.db);
      await expect(
        store.claim("", { expiresAt: 2000, fingerprint: "fp", id: "job-1" }, 0),
      ).rejects.toThrow("key must be");
    } finally {
      compat.close();
    }
  });
});

describe("createSqliteJobDedupeStore", () => {
  it("persists claims across reopening the same database file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-dedupe-"));
    try {
      const path = join(dir, "app.db"),
        record = { expiresAt: 9000, fingerprint: "fp", id: "job-1" };
      const first = createSqliteJobDedupeStore({ path });
      await expect(first.peek("k", 1000)).resolves.toBeNull();
      await expect(first.claim("k", record, 1000)).resolves.toEqual({ kind: "claimed" });
      await expect(
        first.claim("k", { expiresAt: 9500, fingerprint: "fp", id: "job-2" }, 1000),
      ).resolves.toEqual({ kind: "duplicate", record });
      first.close();
      const reopened = createSqliteJobDedupeStore({ path });
      try {
        await expect(reopened.peek("k", 1000)).resolves.toEqual(record);
        await reopened.complete("k", "other", 12_000, 1000);
        await expect(reopened.peek("k", 9500)).resolves.toBeNull();
        await expect(
          reopened.claim("k", { expiresAt: 15_000, fingerprint: "fp", id: "job-2" }, 9500),
        ).resolves.toEqual({ kind: "claimed" });
        await reopened.complete("k", "job-2", 20_000, 9500);
        await expect(reopened.peek("k", 16_000)).resolves.toMatchObject({
          expiresAt: 20_000,
          id: "job-2",
        });
        await reopened.release("k", "other");
        await expect(reopened.peek("k", 16_000)).resolves.not.toBeNull();
        await reopened.release("k", "job-2");
        await expect(reopened.peek("k", 16_000)).resolves.toBeNull();
        await reopened.claim("k2", { expiresAt: 30_000, fingerprint: "fp", id: "job-3" }, 16_000);
        await reopened.complete("k2", "job-3", 16_000, 16_000);
        await expect(reopened.peek("k2", 16_000)).resolves.toBeNull();
        await expect(
          reopened.claim("", { expiresAt: 30_000, fingerprint: "fp", id: "job-4" }, 16_000),
        ).rejects.toThrow("key must be");
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("sweeps expired records when a claim comes due", async () => {
    const store = createSqliteJobDedupeStore({ path: ":memory:" });
    try {
      await store.claim("old", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      await store.claim("new", { expiresAt: 9000, fingerprint: "fp", id: "job-2" }, 2000);
      await expect(store.peek("old", 2000)).resolves.toBeNull();
      await expect(store.peek("new", 2000)).resolves.not.toBeNull();
    } finally {
      store.close();
    }
  });
});
