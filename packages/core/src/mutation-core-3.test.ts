import { describe, expect, it } from "vite-plus/test";
import {
  assertDedupeStoreDeclared,
  claimScheduledOccurrence,
  releaseScheduledClaims,
  settleJobDedupe,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import {
  assertDedupeStoreArgs,
  assertJobDedupeStore,
  assertJobIdempotencyPolicy,
  createMemoryJobDedupeStore,
  dedupeFingerprint,
  dedupeStoreKey,
  defineDeferredJobDedupeStore,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./job-dedupe.ts";

function deferred(): PromiseWithResolvers<undefined> {
  return Promise.withResolvers<undefined>();
}

async function expectPendingUntil(
  pending: Promise<unknown>,
  gate: { resolve(value: undefined): void },
) {
  let settled = false;
  const tracked = pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await new Promise((tick) => {
    setTimeout(tick, 0);
  });
  expect(settled).toBe(false);
  gate.resolve(undefined);
  await pending;
  await tracked;
  expect(settled).toBe(true);
}

function stubStore(overrides: Partial<JobDedupeStore> = {}): JobDedupeStore {
  return {
    scope: "process",
    claim: async () => ({ kind: "claimed" }),
    complete: async () => {},
    peek: async () => null,
    release: async () => {},
    ...overrides,
  };
}

function stubJobs(store: JobDedupeStore | null, policy: JobIdempotencyPolicy | null = null) {
  return {
    dedupeStore: store,
    idempotency: () => policy,
    names: ["alpha", "beta"],
  } as never;
}

const policy: JobIdempotencyPolicy = {
  onPayloadMismatch: "reject",
  retainCompletedMs: 5000,
  retainPendingMs: 1000,
  scope: "job",
};

describe("job claim settlement", () => {
  it("names every idempotent job in the missing store message", () => {
    expect(() => {
      assertDedupeStoreDeclared(stubJobs(null, policy), "the queue transport");
    }).toThrow(
      'the queue transport cannot deduplicate job "alpha", job "beta" without a dedupe store: declare dedupeStore in defineJobs, because this transport has no idempotency primitive and the key must not be silently ignored',
    );
  });

  it("waits for the release of a dead job", async () => {
    const gate = deferred(),
      store = stubStore({ release: async () => gate.promise });
    await expectPendingUntil(
      settleJobDedupe({
        dedupeStoreKey: "key",
        id: "id",
        jobs: stubJobs(store, policy),
        name: "alpha",
        outcome: "dead",
        store,
      }),
      gate,
    );
  });

  it("does not claim an occurrence when occurrence dedupe is off", async () => {
    const claims: string[] = [],
      store = stubStore({
        claim: async (key) => {
          claims.push(key);
          return { kind: "claimed" };
        },
      }),
      outcome = await claimScheduledOccurrence({
        dedupeOccurrence: false,
        jobName: "alpha",
        jobs: stubJobs(store),
        occurrenceId: "occ-1",
        overlap: "allow",
        scheduleId: "sched",
      });
    expect(outcome.kind).toBe("claimed");
    expect(claims).toEqual([]);
  });

  it("waits for releasing the occurrence claim on overlap skip", async () => {
    const gate = deferred(),
      released: string[] = [],
      store = stubStore({
        claim: async (key) =>
          key.endsWith("active")
            ? { kind: "duplicate", record: { expiresAt: 1, fingerprint: "f", id: "other" } }
            : { kind: "claimed" },
        release: async (key) => {
          released.push(key);
          await gate.promise;
        },
      });
    await expectPendingUntil(
      claimScheduledOccurrence({
        dedupeOccurrence: true,
        jobName: "alpha",
        jobs: stubJobs(store),
        occurrenceId: "occ-1",
        overlap: "skip",
        scheduleId: "sched",
      }),
      gate,
    );
    expect(released).toEqual(["schedule\0sched\0occurrence\0occ-1"]);
  });

  it("waits for releasing the active claim", async () => {
    const gate = deferred(),
      store = stubStore({ release: async () => gate.promise });
    await expectPendingUntil(
      releaseScheduledClaims(stubJobs(store), {
        activeKey: "active",
        occurrenceId: "occ-1",
        occurrenceKey: null,
      }),
      gate,
    );
  });

  it("completes the occurrence claim and waits for the active release", async () => {
    const gate = deferred(),
      completed: [string, string, number][] = [],
      store = stubStore({
        complete: async (key, id, retainUntil) => {
          completed.push([key, id, retainUntil]);
        },
        release: async () => gate.promise,
      }),
      before = Date.now();
    await expectPendingUntil(
      settleScheduledOccurrence({
        jobName: "alpha",
        jobs: stubJobs(store, policy),
        occurrenceId: "occ-1",
        outcome: "completed",
        scheduleId: "sched",
      }),
      gate,
    );
    expect(completed).toHaveLength(1);
    expect(completed[0]?.[0]).toBe("schedule\0sched\0occurrence\0occ-1");
    expect(completed[0]?.[1]).toBe("occ-1");
    expect(completed[0]?.[2]).toBeGreaterThanOrEqual(before + 5000);
  });

  it("waits for completing the occurrence claim", async () => {
    const gate = deferred(),
      store = stubStore({ complete: async () => gate.promise });
    await expectPendingUntil(
      settleScheduledOccurrence({
        jobName: "alpha",
        jobs: stubJobs(store, policy),
        occurrenceId: "occ-1",
        outcome: "completed",
        scheduleId: "sched",
      }),
      gate,
    );
  });

  it("waits for releasing the occurrence claim of a dead job", async () => {
    const gate = deferred(),
      released: string[] = [],
      store = stubStore({
        release: async (key) => {
          released.push(key);
          if (released.length === 1) {
            await gate.promise;
          }
        },
      });
    await expectPendingUntil(
      settleScheduledOccurrence({
        jobName: "alpha",
        jobs: stubJobs(store, policy),
        occurrenceId: "occ-1",
        outcome: "dead",
        scheduleId: "sched",
      }),
      gate,
    );
    expect(released).toEqual(["schedule\0sched\0occurrence\0occ-1", "schedule\0sched\0active"]);
  });
});

describe("job dedupe policy boundaries", () => {
  const base = {
    onPayloadMismatch: "reject",
    retainCompletedMs: 0,
    retainPendingMs: 1,
    scope: "job",
  };

  it("accepts the retention bounds exactly", () => {
    expect(assertJobIdempotencyPolicy("alpha", base)).toEqual(base);
    expect(
      assertJobIdempotencyPolicy("alpha", {
        ...base,
        retainCompletedMs: 2_592_000_000,
        retainPendingMs: 2_592_000_000,
      }),
    ).toEqual({ ...base, retainCompletedMs: 2_592_000_000, retainPendingMs: 2_592_000_000 });
  });

  it("rejects retention past the bound", () => {
    expect(() =>
      assertJobIdempotencyPolicy("alpha", { ...base, retainCompletedMs: 2_592_000_001 }),
    ).toThrow("retainCompletedMs must be an integer from 0 to 2592000000");
    expect(() =>
      assertJobIdempotencyPolicy("alpha", { ...base, retainPendingMs: 2_592_000_001 }),
    ).toThrow("retainPendingMs must be an integer from 1 to 2592000000");
  });

  it("names the job in the unknown policy field message", () => {
    expect(() => assertJobIdempotencyPolicy("alpha", { ...base, extra: 1 })).toThrow(
      'job "alpha" idempotency has an unknown field "extra": known fields are onPayloadMismatch, retainCompletedMs, retainPendingMs, scope',
    );
  });

  it("rejects a store missing any of its methods", () => {
    const full = stubStore();
    for (const missing of ["claim", "complete", "peek", "release"] as const) {
      expect(() => assertJobDedupeStore({ ...full, [missing]: 1 })).toThrow(
        "defineJobs dedupeStore must be a job dedupe store with claim, peek, complete, and release",
      );
    }
  });

  it("derives job-scoped and queue-scoped keys and fingerprints", () => {
    expect(dedupeStoreKey(policy, "alpha", "key")).toBe("job\0alpha\0key");
    expect(dedupeStoreKey({ ...policy, scope: "queue" }, "alpha", "key")).toBe("queue\0key");
    expect(dedupeFingerprint(policy, "alpha", "payload")).toBe("payload");
    expect(dedupeFingerprint({ ...policy, scope: "queue" }, "alpha", "payload")).toBe(
      "alpha\0payload",
    );
  });

  it("rejects non-string store arguments and accepts the key length bound", () => {
    expect(() => {
      assertDedupeStoreArgs(1 as never, "id", "fp");
    }).toThrow("job dedupe store key must be a non-empty string of at most 1024 characters");
    expect(() => {
      assertDedupeStoreArgs("key", 1 as never, "fp");
    }).toThrow("job dedupe store id must be a non-empty string");
    expect(() => {
      assertDedupeStoreArgs("key", "id", 1 as never);
    }).toThrow("job dedupe store fingerprint must be a non-empty string");
    expect(() => {
      assertDedupeStoreArgs("k".repeat(1024), "id", "fp");
    }).not.toThrow();
    expect(() => {
      assertDedupeStoreArgs("k".repeat(1025), "id", "fp");
    }).toThrow("at most 1024 characters");
  });
});

describe("memory job dedupe store expiry", () => {
  it("drops a record at its expiry instant for good", async () => {
    const store = createMemoryJobDedupeStore();
    await store.claim("a", { expiresAt: 100, fingerprint: "fp", id: "id-a" }, 0);
    expect(await store.peek("a", 99)).toEqual({ expiresAt: 100, fingerprint: "fp", id: "id-a" });
    expect(await store.peek("a", 100)).toBeNull();
    await store.complete("a", "id-a", 1000, 100);
    expect(await store.peek("a", 500)).toBeNull();
  });

  it("keeps expired records until the store is full", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 10 });
    await store.claim("a", { expiresAt: 100, fingerprint: "fp", id: "id-a" }, 0);
    await store.claim("b", { expiresAt: 1000, fingerprint: "fp", id: "id-b" }, 100);
    await store.complete("a", "id-a", 1000, 100);
    expect(await store.peek("a", 500)).toEqual({ expiresAt: 1000, fingerprint: "fp", id: "id-a" });
  });

  it("cleans expired records instead of evicting live ones when full", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 2 });
    await store.claim("live", { expiresAt: 1000, fingerprint: "fp", id: "id-live" }, 0);
    await store.claim("stale", { expiresAt: 100, fingerprint: "fp", id: "id-stale" }, 0);
    await store.claim("next", { expiresAt: 1000, fingerprint: "fp", id: "id-next" }, 100);
    expect(await store.peek("live", 100)).toEqual({
      expiresAt: 1000,
      fingerprint: "fp",
      id: "id-live",
    });
    expect(await store.peek("stale", 100)).toBeNull();
    expect(await store.peek("next", 100)).toEqual({
      expiresAt: 1000,
      fingerprint: "fp",
      id: "id-next",
    });
  });

  it("evicts the oldest record when full of live records", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 2 });
    await store.claim("a", { expiresAt: 1000, fingerprint: "fp", id: "id-a" }, 0);
    await store.claim("b", { expiresAt: 1000, fingerprint: "fp", id: "id-b" }, 0);
    await store.claim("c", { expiresAt: 1000, fingerprint: "fp", id: "id-c" }, 0);
    expect(await store.peek("a", 0)).toBeNull();
    expect(await store.peek("b", 0)).not.toBeNull();
    expect(await store.peek("c", 0)).not.toBeNull();
  });

  it("deletes a record completed with no retention left", async () => {
    const store = createMemoryJobDedupeStore();
    await store.claim("a", { expiresAt: 1000, fingerprint: "fp", id: "id-a" }, 0);
    await store.complete("a", "id-a", 100, 100);
    expect(await store.peek("a", 50)).toBeNull();
  });
});

describe("deferred job dedupe store", () => {
  it("binds the environment and forwards calls", async () => {
    const seen: string[] = [],
      deferredStore = defineDeferredJobDedupeStore(
        (env) => {
          seen.push(String(env));
          return stubStore();
        },
        { scope: "process" },
      );
    deferredStore.bind("production");
    await deferredStore.store.claim("key", { expiresAt: 1, fingerprint: "fp", id: "id" }, 0);
    expect(seen).toEqual(["production"]);
  });

  it("waits for the underlying complete and release", async () => {
    const completeGate = deferred(),
      releaseGate = deferred(),
      deferredStore = defineDeferredJobDedupeStore(
        () =>
          stubStore({
            complete: async () => completeGate.promise,
            release: async () => releaseGate.promise,
          }),
        { scope: "process" },
      );
    deferredStore.bind(null);
    await expectPendingUntil(deferredStore.store.complete("key", "id", 100, 0), completeGate);
    await expectPendingUntil(deferredStore.store.release("key", "id"), releaseGate);
  });
});
