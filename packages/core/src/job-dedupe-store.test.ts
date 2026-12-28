import { describe, expect, it } from "vite-plus/test";
import { createMemoryJobDedupeStore, defineDeferredJobDedupeStore } from "./jobs.ts";

function recordOf(id: string, expiresAt: number) {
  return { expiresAt, fingerprint: "fp", id };
}

describe("memory job dedupe store", () => {
  it("claims, peeks, completes, and releases records", async () => {
    const store = createMemoryJobDedupeStore(),
      record = { expiresAt: 2000, fingerprint: "fp", id: "job-1" };
    await expect(store.peek("k", 1000)).resolves.toBeNull();
    await expect(store.claim("k", record, 1000)).resolves.toEqual({ kind: "claimed" });
    await expect(store.peek("k", 1000)).resolves.toEqual(record);
    await expect(
      store.claim("k", { expiresAt: 3000, fingerprint: "fp", id: "job-2" }, 1000),
    ).resolves.toEqual({ kind: "duplicate", record });
    await store.complete("k", "other", 5000, 1000);
    await expect(store.peek("k", 2500)).resolves.toBeNull();
    await expect(store.claim("k", { ...record, expiresAt: 4000 }, 2500)).resolves.toEqual({
      kind: "claimed",
    });
    await store.complete("k", "job-1", 6000, 2500);
    await expect(store.peek("k", 5000)).resolves.toMatchObject({ expiresAt: 6000 });
    await store.release("k", "other");
    await expect(store.peek("k", 5000)).resolves.not.toBeNull();
    await store.release("k", "job-1");
    await expect(store.peek("k", 5000)).resolves.toBeNull();
    await store.release("missing", "job-1");
    await store.complete("missing", "job-1", 9000, 5000);
    await store.claim("k2", { ...record, expiresAt: 9000 }, 5000);
    await store.complete("k2", "job-1", 5000, 5000);
    await expect(store.peek("k2", 5000)).resolves.toBeNull();
  });

  it("bounds entries by evicting expired records first, then the oldest", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 2 });
    await store.claim("a", recordOf("a", 1000), 0);
    await store.claim("b", recordOf("b", 9000), 0);
    await store.claim("c", recordOf("c", 9000), 2000);
    await expect(store.peek("b", 2000)).resolves.not.toBeNull();
    await expect(store.peek("c", 2000)).resolves.not.toBeNull();
    await store.claim("d", recordOf("d", 9000), 2000);
    await expect(store.peek("b", 2000)).resolves.toBeNull();
    await expect(store.peek("d", 2000)).resolves.not.toBeNull();
    expect(() => createMemoryJobDedupeStore({ maxEntries: 0 })).toThrow("maxEntries must be");
  });

  it("rejects invalid claim arguments", async () => {
    const store = createMemoryJobDedupeStore(),
      record = { expiresAt: 2000, fingerprint: "fp", id: "job-1" };
    await expect(store.claim("", record, 0)).rejects.toThrow("key must be");
    await expect(store.claim("k".repeat(1025), record, 0)).rejects.toThrow("key must be");
    await expect(store.claim("k", { ...record, id: "" }, 0)).rejects.toThrow("id must be");
    await expect(store.claim("k", { ...record, fingerprint: "" }, 0)).rejects.toThrow(
      "fingerprint must be",
    );
  });

  it("binds a deferred store from the environment", async () => {
    const deferred = defineDeferredJobDedupeStore(() => createMemoryJobDedupeStore(), {
      scope: "process",
    });
    deferred.bind(undefined);
    deferred.bind({});
    const record = { expiresAt: 2000, fingerprint: "fp", id: "job-1" };
    await expect(deferred.store.claim("k", record, 0)).resolves.toEqual({ kind: "claimed" });
    await expect(deferred.store.peek("k", 0)).resolves.toEqual(record);
    await deferred.store.complete("k", "job-1", 3000, 0);
    await expect(deferred.store.peek("k", 2500)).resolves.toMatchObject({ expiresAt: 3000 });
    await deferred.store.release("k", "job-1");
    await expect(deferred.store.peek("k", 0)).resolves.toBeNull();
  });
});

describe("memory job dedupe store eviction edges", () => {
  it("reclaims an expired record at capacity without evicting live records", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 2 });
    await store.claim("a", recordOf("a", 100), 0);
    await store.claim("b", recordOf("b", 10_000), 0);
    await expect(store.claim("a", recordOf("a2", 10_000), 1000)).resolves.toEqual({
      kind: "claimed",
    });
    await expect(store.peek("b", 1000)).resolves.toMatchObject({ id: "b" });
  });
});
