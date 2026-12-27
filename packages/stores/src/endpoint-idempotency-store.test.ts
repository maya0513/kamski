import { describe, expect, it } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createD1EndpointIdempotencyStore } from "./d1.ts";
import { createSqliteEndpointIdempotencyStore } from "./sqlite.ts";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";

const response = {
  body: '{"id":"order-1"}',
  headers: [["content-type", "application/json"]] as const,
  status: 201,
};

describe("createD1EndpointIdempotencyStore", () => {
  it("claims atomically, stores the completed response, and releases", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db),
        record = { expiresAt: 2000, fingerprint: "fp", id: "claim-1" };
      expect(store.scope).toBe("shared");
      await expect(store.peek("k", 1000)).resolves.toBeNull();
      await expect(store.claim("k", record, 1000)).resolves.toEqual({ kind: "claimed" });
      await expect(store.peek("k", 1000)).resolves.toEqual({ ...record, response: null });
      await expect(
        store.claim("k", { expiresAt: 3000, fingerprint: "fp", id: "claim-2" }, 1000),
      ).resolves.toEqual({ kind: "duplicate", record: { ...record, response: null } });
      await store.complete("k", "other", response, 9000, 1000);
      await expect(store.peek("k", 2500)).resolves.toBeNull();
      await expect(
        store.claim("k", { expiresAt: 4000, fingerprint: "fp", id: "claim-2" }, 2500),
      ).resolves.toEqual({ kind: "claimed" });
      await store.complete("k", "claim-2", response, 8000, 2500);
      await expect(store.peek("k", 7000)).resolves.toEqual({
        expiresAt: 8000,
        fingerprint: "fp",
        id: "claim-2",
        response,
      });
      await store.release("k", "other");
      await expect(store.peek("k", 7000)).resolves.not.toBeNull();
      await store.release("k", "claim-2");
      await expect(store.peek("k", 7000)).resolves.toBeNull();
      await store.claim("k2", { expiresAt: 9000, fingerprint: "fp", id: "claim-3" }, 7000);
      await store.complete("k2", "claim-3", response, 7000, 7000);
      await expect(store.peek("k2", 7000)).resolves.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("sweeps expired records when a claim comes due", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db);
      await store.claim("old", { expiresAt: 1000, fingerprint: "fp", id: "claim-1" }, 0);
      await store.claim("new", { expiresAt: 9000, fingerprint: "fp", id: "claim-2" }, 2000);
      await expect(store.peek("old", 2000)).resolves.toBeNull();
      await expect(store.peek("new", 2000)).resolves.not.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("evicts the earliest-expiring entries at the cap and keeps duplicates", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db, { maxEntries: 2 });
      await store.claim("a", { expiresAt: 5000, fingerprint: "fp", id: "claim-a" }, 0);
      await store.claim("b", { expiresAt: 9000, fingerprint: "fp", id: "claim-b" }, 0);
      await expect(
        store.claim("b", { expiresAt: 9000, fingerprint: "fp", id: "claim-x" }, 100),
      ).resolves.toMatchObject({ kind: "duplicate" });
      await expect(store.peek("a", 100)).resolves.not.toBeNull();
      await store.claim("c", { expiresAt: 9000, fingerprint: "fp", id: "claim-c" }, 100);
      await expect(store.peek("a", 100)).resolves.toBeNull();
      await expect(store.peek("b", 100)).resolves.not.toBeNull();
      await expect(store.peek("c", 100)).resolves.not.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("rejects invalid arguments and a corrupted stored response", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db);
      await expect(
        store.claim("", { expiresAt: 2000, fingerprint: "fp", id: "claim-1" }, 0),
      ).rejects.toThrow("store key");
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
      await expect(
        store.complete("k", "claim-1", { body: "x", headers: [], status: 99 }, 9000, 0),
      ).rejects.toThrow("integer status");
      compat.raw
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_status = 200, response_headers = 'not json', response_body = 'x' WHERE key = 'k'",
        )
        .run();
      await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
      compat.raw
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_headers = '[[\"name\"]]' WHERE key = 'k'",
        )
        .run();
      await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
      compat.raw
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_headers = '[]', response_body = NULL WHERE key = 'k'",
        )
        .run();
      await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
      const corruptedHeaders = async (headers: string): Promise<void> => {
        compat.raw
          .prepare(
            "UPDATE endpoint_idempotency_keys SET response_headers = ?, response_body = 'x' WHERE key = 'k'",
          )
          .run(headers);
        await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
      };
      await corruptedHeaders("{}");
      await corruptedHeaders('["name"]');
      await corruptedHeaders('[[1, "value"]]');
      await corruptedHeaders('[["name", 1]]');
      await corruptedHeaders('[["name", "value"], ["bad"]]');
      await corruptedHeaders('[["bad"], ["name", "value"]]');
      await corruptedHeaders('[["name", "value", "extra"]]');
      compat.raw
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_headers = NULL, response_body = 'x' WHERE key = 'k'",
        )
        .run();
      await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
    } finally {
      compat.close();
    }
    expect(() => createD1EndpointIdempotencyStore(createD1Compat().db, { maxEntries: 0 })).toThrow(
      "maxEntries must be a positive integer",
    );
  });
});

describe("createSqliteEndpointIdempotencyStore", () => {
  it("persists claims and completed responses across reopening the same file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-idempotency-"));
    try {
      const path = join(dir, "app.db"),
        record = { expiresAt: 9000, fingerprint: "fp", id: "claim-1" };
      const first = createSqliteEndpointIdempotencyStore({ path });
      expect(first.scope).toBe("host");
      await expect(first.peek("k", 1000)).resolves.toBeNull();
      await expect(first.claim("k", record, 1000)).resolves.toEqual({ kind: "claimed" });
      await expect(
        first.claim("k", { expiresAt: 9500, fingerprint: "fp", id: "claim-2" }, 1000),
      ).resolves.toEqual({ kind: "duplicate", record: { ...record, response: null } });
      await first.complete("k", "claim-1", response, 20_000, 1000);
      first.close();
      const reopened = createSqliteEndpointIdempotencyStore({ path });
      try {
        await expect(reopened.peek("k", 1000)).resolves.toEqual({
          expiresAt: 20_000,
          fingerprint: "fp",
          id: "claim-1",
          response,
        });
        await reopened.complete("k", "other", response, 30_000, 1000);
        await expect(reopened.peek("k", 25_000)).resolves.toBeNull();
        await expect(
          reopened.claim("k", { expiresAt: 40_000, fingerprint: "fp", id: "claim-2" }, 25_000),
        ).resolves.toEqual({ kind: "claimed" });
        await reopened.release("k", "other");
        await expect(reopened.peek("k", 25_000)).resolves.not.toBeNull();
        await reopened.release("k", "claim-2");
        await expect(reopened.peek("k", 25_000)).resolves.toBeNull();
        await reopened.claim("k2", { expiresAt: 50_000, fingerprint: "fp", id: "claim-3" }, 25_000);
        await reopened.complete("k2", "claim-3", response, 25_000, 25_000);
        await expect(reopened.peek("k2", 25_000)).resolves.toBeNull();
        await expect(
          reopened.claim("", { expiresAt: 50_000, fingerprint: "fp", id: "claim-4" }, 25_000),
        ).rejects.toThrow("store key");
        await expect(
          reopened.complete("k2", "claim-3", { body: "x", headers: [], status: 600 }, 50_000, 0),
        ).rejects.toThrow("integer status");
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("sweeps expired records and evicts at the cap", async () => {
    const store = createSqliteEndpointIdempotencyStore({ maxEntries: 2, path: ":memory:" });
    try {
      expect(store.scope).toBe("process");
      await store.claim("old", { expiresAt: 1000, fingerprint: "fp", id: "claim-1" }, 0);
      await store.claim("new", { expiresAt: 9000, fingerprint: "fp", id: "claim-2" }, 2000);
      await expect(store.peek("old", 2000)).resolves.toBeNull();
      await store.claim("third", { expiresAt: 9500, fingerprint: "fp", id: "claim-3" }, 2000);
      await expect(
        store.claim("third", { expiresAt: 9500, fingerprint: "fp", id: "claim-x" }, 2100),
      ).resolves.toMatchObject({ kind: "duplicate" });
      await expect(store.peek("new", 2100)).resolves.not.toBeNull();
      await store.claim("fourth", { expiresAt: 9900, fingerprint: "fp", id: "claim-4" }, 2100);
      await expect(store.peek("new", 2100)).resolves.toBeNull();
      await expect(store.peek("third", 2100)).resolves.not.toBeNull();
      await expect(store.peek("fourth", 2100)).resolves.not.toBeNull();
    } finally {
      store.close();
    }
    expect(() => createSqliteEndpointIdempotencyStore({ maxEntries: 0, path: ":memory:" })).toThrow(
      "maxEntries must be a positive integer",
    );
  });
});

type IdempotencyStore = ReturnType<typeof createD1EndpointIdempotencyStore>;

async function inBothStores(check: (store: IdempotencyStore) => Promise<void>): Promise<void> {
  const compat = createD1Compat();
  const sqlite = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
  try {
    await check(createD1EndpointIdempotencyStore(compat.db));
    await check(sqlite);
  } finally {
    compat.close();
    sqlite.close();
  }
}

describe("endpoint idempotency claim boundaries", () => {
  it("lets exactly one of two competing claims win in d1 and sqlite", async () => {
    await inBothStores(async (store) => {
      const results = await Promise.all([
        store.claim("k", { expiresAt: 9000, fingerprint: "fp-a", id: "claim-a" }, 1000),
        store.claim("k", { expiresAt: 9000, fingerprint: "fp-b", id: "claim-b" }, 1000),
      ]);
      expect(results.map((result) => result.kind).toSorted()).toEqual(["claimed", "duplicate"]);
      const winner = results[0].kind === "claimed" ? "claim-a" : "claim-b";
      const duplicate = results.find((result) => result.kind === "duplicate");
      expect(duplicate).toMatchObject({ record: { id: winner } });
      await store.complete("k", winner === "claim-a" ? "claim-b" : "claim-a", response, 9500, 1000);
      await expect(store.peek("k", 1000)).resolves.toMatchObject({ id: winner, response: null });
      await store.release("k", winner);
    });
  });

  it("hands an expired claim to the next claimant exactly at its expiry", async () => {
    await inBothStores(async (store) => {
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp-a", id: "claim-a" }, 0);
      await expect(
        store.claim("k", { expiresAt: 2000, fingerprint: "fp-b", id: "claim-b" }, 999),
      ).resolves.toMatchObject({ kind: "duplicate", record: { id: "claim-a" } });
      await expect(store.peek("k", 1000)).resolves.toBeNull();
      await expect(
        store.claim("k", { expiresAt: 2000, fingerprint: "fp-b", id: "claim-b" }, 1000),
      ).resolves.toEqual({ kind: "claimed" });
      await expect(store.peek("k", 1000)).resolves.toEqual({
        expiresAt: 2000,
        fingerprint: "fp-b",
        id: "claim-b",
        response: null,
      });
      await store.release("k", "claim-b");
    });
  });

  it("deletes the record when retention ends exactly now, in d1 and sqlite", async () => {
    await inBothStores(async (store) => {
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
      await store.complete("k", "claim-1", response, 100, 100);
      await expect(store.peek("k", 99)).resolves.toBeNull();
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-2" }, 0);
      await store.complete("k", "claim-2", response, 99, 100);
      await expect(store.peek("k", 98)).resolves.toBeNull();
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-3" }, 0);
      await store.complete("k", "claim-3", response, 101, 100);
      await expect(store.peek("k", 100)).resolves.toMatchObject({ expiresAt: 101, response });
      await store.release("k", "claim-3");
    });
  });
});

describe("endpoint idempotency store lifecycle", () => {
  it("creates the expiry index and closes the sqlite driver", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db);
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
      const indexes = compat.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?")
        .all("endpoint_idempotency_keys")
        .map((row) => row.name);
      expect(indexes).toContain("endpoint_idempotency_keys_expires_at");
    } finally {
      compat.close();
    }
    const sqlite = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
    await sqlite.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
    sqlite.close();
    await expect(sqlite.peek("k", 0)).rejects.toThrow();
  });

  it("waits for d1 schema creation before completing or releasing", async () => {
    await Promise.all(
      [
        async (store: IdempotencyStore) => store.complete("k", "claim-1", response, 9000, 0),
        async (store: IdempotencyStore) => store.release("k", "claim-1"),
      ].map(async (call) => {
        const compat = createD1Compat(),
          gate = createGate(),
          preparedSql: string[] = [],
          store = createD1EndpointIdempotencyStore(
            gatedDb({ compat, gate, gateBatch: (_sqls, count) => count === 1, preparedSql }),
          );
        try {
          gate.arm();
          const pending = call(store);
          await expectPending(pending);
          gate.release();
          await pending;
        } finally {
          compat.close();
        }
      }),
    );
  });

  it("waits for d1 complete and release writes", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1EndpointIdempotencyStore(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) =>
            sql.startsWith("DELETE FROM endpoint_idempotency_keys") ||
            sql.startsWith("UPDATE endpoint_idempotency_keys"),
          preparedSql,
        }),
      );
    try {
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
      gate.arm();
      const completing = store.complete("k", "claim-1", response, 9500, 0);
      await expectPending(completing);
      gate.release();
      await completing;
      await expect(store.peek("k", 0)).resolves.toMatchObject({ expiresAt: 9500, response });
      gate.arm();
      const expiring = store.complete("k", "claim-1", response, 100, 100);
      await expectPending(expiring);
      gate.release();
      await expiring;
      await expect(store.peek("k", 99)).resolves.toBeNull();
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-2" }, 0);
      gate.arm();
      const releasing = store.release("k", "claim-2");
      await expectPending(releasing);
      gate.release();
      await releasing;
      await expect(store.peek("k", 0)).resolves.toBeNull();
    } finally {
      compat.close();
    }
  });
});
