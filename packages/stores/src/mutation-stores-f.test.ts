import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import { createD1EndpointIdempotencyStore } from "./endpoint-idempotency-store-d1.ts";
import { createSqliteEndpointIdempotencyStore } from "./endpoint-idempotency-store-sqlite.ts";
import { decodeEndpointResponse } from "./endpoint-idempotency-store.ts";
import { createD1JobDedupeStore } from "./job-dedupe-store-d1.ts";
import { createSqliteJobDedupeStore } from "./job-dedupe-store-sqlite.ts";

const response = { body: "ok", headers: [["x-a", "1"]] as [string, string][], status: 200 };

describe("decodeEndpointResponse survivor edges", () => {
  it("returns null only when status, headers, and body are all null", () => {
    expect(
      decodeEndpointResponse({
        response_body: null,
        response_headers: null,
        response_status: null,
      }),
    ).toBeNull();
    expect(
      decodeEndpointResponse({
        response_body: "ok",
        response_headers: '[["x-a","1"]]',
        response_status: 200,
      }),
    ).toEqual(response);
    for (const row of [
      { response_body: "ok", response_headers: null, response_status: null },
      { response_body: null, response_headers: "[]", response_status: null },
      { response_body: null, response_headers: null, response_status: 200 },
    ]) {
      expect(() => decodeEndpointResponse(row)).toThrow("endpoint idempotency record is corrupted");
    }
  });

  it("accepts status 100 and 599 and rejects 99 and 600", () => {
    for (const status of [100, 599]) {
      expect(
        decodeEndpointResponse({
          response_body: "ok",
          response_headers: "[]",
          response_status: status,
        })?.status,
      ).toBe(status);
    }
    for (const status of [99, 600]) {
      expect(() =>
        decodeEndpointResponse({
          response_body: "ok",
          response_headers: "[]",
          response_status: status,
        }),
      ).toThrow("endpoint idempotency record is corrupted");
    }
  });

  it("rejects a header pair with an empty name", () => {
    expect(() =>
      decodeEndpointResponse({
        response_body: "ok",
        response_headers: '[["","1"]]',
        response_status: 200,
      }),
    ).toThrow("endpoint idempotency record is corrupted");
  });
});

describe("endpoint idempotency store survivor edges", () => {
  it("names the d1 and sqlite factories in the maxEntries error", () => {
    const compat = createD1Compat();
    expect(() => createD1EndpointIdempotencyStore(compat.db, { maxEntries: 0 })).toThrow(
      "d1 endpoint idempotency store maxEntries must be a positive integer",
    );
    compat.close();
    expect(() => createSqliteEndpointIdempotencyStore({ maxEntries: 0, path: ":memory:" })).toThrow(
      "sqlite endpoint idempotency store maxEntries must be a positive integer",
    );
  });

  it("rejects empty keys and ids in complete, peek, and release on d1", async () => {
    const compat = createD1Compat();
    const store = createD1EndpointIdempotencyStore(compat.db);
    await expect(store.complete("", "id", response, 2000, 1000)).rejects.toThrow();
    await expect(store.peek("", 1000)).rejects.toThrow();
    await expect(store.release("", "id")).rejects.toThrow();
    compat.close();
  });

  it("rejects empty keys and ids in complete, peek, and release on sqlite", async () => {
    const store = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
    await expect(store.complete("", "id", response, 2000, 1000)).rejects.toThrow();
    await expect(store.peek("", 1000)).rejects.toThrow();
    await expect(store.release("", "id")).rejects.toThrow();
    store.close();
  });

  it("claims again at the exact expiry instant on sqlite", async () => {
    const store = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(
      store.claim("k", { expiresAt: 2000, fingerprint: "fp", id: "b" }, 1000),
    ).resolves.toEqual({ kind: "claimed" });
    store.close();
  });

  it("evicts nothing while below maxEntries on sqlite", async () => {
    const store = createSqliteEndpointIdempotencyStore({ maxEntries: 10, path: ":memory:" });
    await store.claim("a", { expiresAt: 10_000, fingerprint: "fp", id: "a" }, 0);
    await store.claim("b", { expiresAt: 10_000, fingerprint: "fp", id: "b" }, 0);
    await expect(store.peek("a", 0)).resolves.toMatchObject({ id: "a" });
    await expect(store.peek("b", 0)).resolves.toMatchObject({ id: "b" });
    store.close();
  });

  it("evicts nothing when re-claiming an expired key below maxEntries on sqlite", async () => {
    const store = createSqliteEndpointIdempotencyStore({ maxEntries: 10, path: ":memory:" });
    await store.claim("a", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await store.claim("b", { expiresAt: 10_000, fingerprint: "fp", id: "b" }, 0);
    await store.claim("a", { expiresAt: 20_000, fingerprint: "fp", id: "a2" }, 1000);
    await expect(store.peek("b", 1000)).resolves.toMatchObject({ id: "b" });
    store.close();
  });

  it("evicts nothing when re-claiming an expired key at capacity on sqlite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-endpoint-"));
    try {
      const path = join(dir, "app.db");
      const first = createSqliteEndpointIdempotencyStore({ maxEntries: 10, path });
      await first.claim("a", { expiresAt: 5000, fingerprint: "fp", id: "a" }, 0);
      await first.claim("b", { expiresAt: 20_000, fingerprint: "fp", id: "b" }, 0);
      await first.claim("c", { expiresAt: 20_000, fingerprint: "fp", id: "c" }, 0);
      await first.claim("d", { expiresAt: 1000, fingerprint: "fp", id: "d" }, 0);
      first.close();
      const store = createSqliteEndpointIdempotencyStore({ maxEntries: 2, path });
      await store.claim("a", { expiresAt: 30_000, fingerprint: "fp", id: "a2" }, 5000);
      await expect(store.peek("b", 5000)).resolves.toMatchObject({ id: "b" });
      await expect(store.peek("c", 5000)).resolves.toMatchObject({ id: "c" });
      store.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("does not resurrect an expired row completed after peek deleted it on sqlite", async () => {
    const store = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(store.peek("k", 1000)).resolves.toBeNull();
    await store.complete("k", "a", response, 5000, 1000);
    await expect(store.peek("k", 1000)).resolves.toBeNull();
    store.close();
  });

  it("does not settle peek of an expired row until the delete settles on d1", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1EndpointIdempotencyStore(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) => sql === "DELETE FROM endpoint_idempotency_keys WHERE key = ?",
          preparedSql,
        }),
      );
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    gate.arm();
    const peeking = store.peek("k", 1000);
    await expectPending(peeking);
    gate.release();
    await expect(peeking).resolves.toBeNull();
    compat.close();
  });
});

describe("job dedupe store survivor edges", () => {
  it("rejects empty keys and ids in complete, peek, and release on d1", async () => {
    const compat = createD1Compat();
    const store = createD1JobDedupeStore(compat.db);
    await expect(store.complete("", "id", 2000, 1000)).rejects.toThrow();
    await expect(store.peek("", 1000)).rejects.toThrow();
    await expect(store.release("", "id")).rejects.toThrow();
    compat.close();
  });

  it("rejects empty keys and ids in complete, peek, and release on sqlite", async () => {
    const store = createSqliteJobDedupeStore({ path: ":memory:" });
    await expect(store.complete("", "id", 2000, 1000)).rejects.toThrow();
    await expect(store.peek("", 1000)).rejects.toThrow();
    await expect(store.release("", "id")).rejects.toThrow();
    store.close();
  });

  it("peeks null at the exact expiry instant on d1 and sqlite", async () => {
    const compat = createD1Compat();
    const d1 = createD1JobDedupeStore(compat.db);
    await d1.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(d1.peek("k", 1000)).resolves.toBeNull();
    compat.close();
    const sqlite = createSqliteJobDedupeStore({ path: ":memory:" });
    await sqlite.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(sqlite.peek("k", 1000)).resolves.toBeNull();
    sqlite.close();
  });

  it("claims again at the exact expiry instant on sqlite", async () => {
    const store = createSqliteJobDedupeStore({ path: ":memory:" });
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(
      store.claim("k", { expiresAt: 2000, fingerprint: "fp", id: "b" }, 1000),
    ).resolves.toEqual({ kind: "claimed" });
    store.close();
  });

  it("does not resurrect an expired row completed after peek deleted it on sqlite", async () => {
    const store = createSqliteJobDedupeStore({ path: ":memory:" });
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    await expect(store.peek("k", 1000)).resolves.toBeNull();
    await store.complete("k", "a", 5000, 1000);
    await expect(store.peek("k", 1000)).resolves.toBeNull();
    store.close();
  });

  it("does not settle peek of an expired row until the delete settles on d1", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1JobDedupeStore(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) => sql === "DELETE FROM job_dedupe_keys WHERE key = ?",
          preparedSql,
        }),
      );
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "a" }, 0);
    gate.arm();
    const peeking = store.peek("k", 1000);
    await expectPending(peeking);
    gate.release();
    await expect(peeking).resolves.toBeNull();
    compat.close();
  });
});
