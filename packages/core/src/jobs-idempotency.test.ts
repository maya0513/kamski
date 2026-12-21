import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  createMemoryJobQueue,
  defineJobs,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./jobs.ts";

const policy: JobIdempotencyPolicy = {
  onPayloadMismatch: "reject",
  retainCompletedMs: 60_000,
  retainPendingMs: 60_000,
  scope: "job",
};

function noticeJobs(
  handler: (noticeId: string) => void,
  overrides: Partial<JobIdempotencyPolicy> = {},
  dedupeStore?: JobDedupeStore,
) {
  return defineJobs({
    ...(dedupeStore === undefined ? {} : { dedupeStore }),
    jobs: {
      send: {
        handler: (_ctx: null, payload, job) => {
          handler(`${payload.noticeId}:${job.id}:${job.idempotencyKey}`);
        },
        idempotency: { ...policy, ...overrides },
        payload: v.object({ noticeId: v.string() }),
      },
      tick: { handler: () => {}, payload: v.null() },
    },
  });
}

describe("idempotency declaration", () => {
  it("rejects incomplete or invalid policies and stores", () => {
    const base = { handler: () => {}, payload: v.null() };
    expect(() => defineJobs({ jobs: { a: { ...base, idempotency: null as never } } })).toThrow(
      "idempotency must declare",
    );
    expect(() =>
      defineJobs({ jobs: { a: { ...base, idempotency: { ...policy, extra: 1 } as never } } }),
    ).toThrow("unknown field");
    expect(() =>
      defineJobs({
        jobs: { a: { ...base, idempotency: { ...policy, scope: "global" as never } } },
      }),
    ).toThrow('scope must be "job" or "queue"');
    expect(() =>
      defineJobs({ jobs: { a: { ...base, idempotency: { ...policy, retainPendingMs: 0 } } } }),
    ).toThrow("retainPendingMs must be");
    expect(() =>
      defineJobs({
        jobs: { a: { ...base, idempotency: { ...policy, retainPendingMs: 2_592_000_001 } } },
      }),
    ).toThrow("retainPendingMs must be");
    expect(() =>
      defineJobs({ jobs: { a: { ...base, idempotency: { ...policy, retainCompletedMs: -1 } } } }),
    ).toThrow("retainCompletedMs must be");
    expect(() =>
      defineJobs({
        jobs: { a: { ...base, idempotency: { ...policy, retainCompletedMs: 1.5 } } },
      }),
    ).toThrow("retainCompletedMs must be");
    expect(() =>
      defineJobs({
        jobs: { a: { ...base, idempotency: { ...policy, onPayloadMismatch: "merge" as never } } },
      }),
    ).toThrow("onPayloadMismatch must be");
    expect(() => defineJobs({ dedupeStore: {} as never, jobs: { a: base } })).toThrow(
      "dedupeStore must be a job dedupe store",
    );
    const jobs = noticeJobs(() => {});
    expect(jobs.idempotency("send")).toEqual(policy);
    expect(jobs.idempotency("tick")).toBeNull();
    expect(jobs.dedupeStore).toBeNull();
  });

  it("requires the key exactly where idempotency is declared", async () => {
    const queue = createMemoryJobQueue({ ctx: () => null, jobs: noticeJobs(() => {}) });
    await expect(queue.enqueue("send", { noticeId: "n1" })).rejects.toThrow(
      "enqueue must supply idempotencyKey",
    );
    await expect(queue.enqueue("tick", null, { idempotencyKey: "k" })).rejects.toThrow(
      "does not declare idempotency",
    );
    await expect(queue.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "" })).rejects.toThrow(
      "idempotencyKey must be",
    );
    await expect(
      queue.enqueue("send", { noticeId: "n1" }, { idempotencyKey: 42 as never }),
    ).rejects.toThrow("idempotencyKey must be");
    await expect(
      queue.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k".repeat(513) }),
    ).rejects.toThrow("idempotencyKey must be");
  });
});

describe("memory queue idempotency", () => {
  it("drops duplicates while pending and after completion within retention", async () => {
    const seen: string[] = [],
      queue = createMemoryJobQueue({
        ctx: () => null,
        jobs: noticeJobs((entry) => seen.push(entry)),
      });
    const first = await queue.enqueue(
      "send",
      { noticeId: "n1" },
      { delayMs: 20, id: "corr-1", idempotencyKey: "notice-1" },
    );
    const duplicate = await queue.enqueue(
      "send",
      { noticeId: "n1" },
      { id: "corr-2", idempotencyKey: "notice-1" },
    );
    expect(first).toEqual({ effectiveDelayMs: 20, id: "corr-1", kind: "enqueued" });
    expect(duplicate).toEqual({ id: "corr-1", idempotencyKey: "notice-1", kind: "duplicate" });
    await queue.drain();
    expect(seen).toEqual(["n1:corr-1:notice-1"]);
    const afterCompletion = await queue.enqueue(
      "send",
      { noticeId: "n1" },
      { idempotencyKey: "notice-1" },
    );
    expect(afterCompletion.kind).toBe("duplicate");
    expect(seen).toHaveLength(1);
  });

  it("allows the same correlation id on distinct jobs", async () => {
    const seen: string[] = [],
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: (_ctx: null, _payload, job) => {
              seen.push(job.id);
            },
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs });
    await queue.enqueue("tick", null, { id: "same" });
    await queue.enqueue("tick", null, { id: "same" });
    await queue.drain();
    expect(seen).toEqual(["same", "same"]);
  });

  it("rejects or drops a reused key with a different payload as declared", async () => {
    const rejecting = createMemoryJobQueue({ ctx: () => null, jobs: noticeJobs(() => {}) });
    await rejecting.enqueue("send", { noticeId: "n1" }, { delayMs: 20, idempotencyKey: "k" });
    await expect(
      rejecting.enqueue("send", { noticeId: "n2" }, { idempotencyKey: "k" }),
    ).rejects.toThrow("already used with a different payload");
    await rejecting.drain();
    const seen: string[] = [],
      dropping = createMemoryJobQueue({
        ctx: () => null,
        jobs: noticeJobs((entry) => seen.push(entry), { onPayloadMismatch: "duplicate" }),
      });
    await dropping.enqueue("send", { noticeId: "n1" }, { delayMs: 20, idempotencyKey: "k" });
    const duplicate = await dropping.enqueue("send", { noticeId: "n2" }, { idempotencyKey: "k" });
    expect(duplicate.kind).toBe("duplicate");
    await dropping.drain();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("n1:");
  });
});

describe("memory queue idempotency scope", () => {
  it("scopes keys by job or by queue as declared", async () => {
    const seen: string[] = [],
      jobScoped = defineJobs({
        jobs: {
          a: {
            handler: () => {
              seen.push("a");
            },
            idempotency: policy,
            payload: v.null(),
          },
          b: {
            handler: () => {
              seen.push("b");
            },
            idempotency: policy,
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs: jobScoped });
    await queue.enqueue("a", null, { idempotencyKey: "same" });
    await queue.enqueue("b", null, { idempotencyKey: "same" });
    await queue.drain();
    expect(seen.toSorted()).toEqual(["a", "b"]);
    const queueScoped = defineJobs({
        jobs: {
          a: {
            handler: () => {},
            idempotency: { ...policy, scope: "queue" as const },
            payload: v.null(),
          },
          b: {
            handler: () => {},
            idempotency: { ...policy, scope: "queue" as const },
            payload: v.null(),
          },
        },
      }),
      queueQueue = createMemoryJobQueue({ ctx: () => null, jobs: queueScoped });
    await queueQueue.enqueue("a", null, { delayMs: 20, idempotencyKey: "same" });
    await expect(queueQueue.enqueue("b", null, { idempotencyKey: "same" })).rejects.toThrow(
      "already used with a different payload",
    );
    await queueQueue.drain();
  });

  it("releases the key on dead letter and after completed retention expires", async () => {
    let calls = 0;
    const failing = defineJobs({
        jobs: {
          send: {
            handler: () => {
              calls += 1;
              throw new Error("down");
            },
            idempotency: policy,
            maxAttempts: 1,
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs: failing });
    await queue.enqueue("send", null, { id: "corr", idempotencyKey: "k" });
    await queue.drain();
    expect(queue.deadLetters()).toEqual([
      {
        attempts: 1,
        deadAt: expect.any(String),
        errorName: "Error",
        id: "corr",
        idempotencyKey: "k",
        name: "send",
        payload: null,
        scheduleId: null,
        scheduledAt: null,
      },
    ]);
    const again = await queue.enqueue("send", null, { idempotencyKey: "k" });
    expect(again.kind).toBe("enqueued");
    await queue.drain();
    expect(calls).toBe(2);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
      const seen: string[] = [],
        expiring = createMemoryJobQueue({
          ctx: () => null,
          jobs: noticeJobs((entry) => seen.push(entry), { retainCompletedMs: 1000 }),
        });
      await expiring.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" });
      await expiring.drain();
      vi.setSystemTime(new Date("2026-12-20T00:00:02Z"));
      const afterExpiry = await expiring.enqueue(
        "send",
        { noticeId: "n1" },
        { idempotencyKey: "k" },
      );
      expect(afterExpiry.kind).toBe("enqueued");
      await expiring.drain();
      expect(seen).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("memory queue idempotency retention", () => {
  it("keeps the claim across retries", async () => {
    let attempts = 0;
    const jobs = defineJobs({
        jobs: {
          send: {
            handler: () => {
              attempts += 1;
              if (attempts === 1) {
                throw new Error("transient");
              }
            },
            idempotency: policy,
            maxAttempts: 3,
            payload: v.null(),
            retryDelayMs: 30,
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs });
    await queue.enqueue("send", null, { idempotencyKey: "k" });
    await vi.waitFor(() => {
      expect(attempts).toBe(1);
    });
    const duplicate = await queue.enqueue("send", null, { idempotencyKey: "k" });
    expect(duplicate.kind).toBe("duplicate");
    await queue.drain();
    expect(attempts).toBe(2);
  });

  it("does not burn a key when the queue is full and still answers duplicates", async () => {
    let release: (() => void) | null = null;
    const jobs = defineJobs({
        jobs: {
          send: {
            handler: async () => {
              await new Promise<void>((resolve) => {
                release = resolve;
              });
            },
            idempotency: policy,
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ concurrency: 1, ctx: () => null, jobs, maxPending: 1 });
    await queue.enqueue("send", null, { idempotencyKey: "first" });
    await queue.enqueue("send", null, { idempotencyKey: "second" });
    const duplicate = await queue.enqueue("send", null, { idempotencyKey: "second" });
    expect(duplicate.kind).toBe("duplicate");
    await expect(queue.enqueue("send", null, { idempotencyKey: "third" })).rejects.toThrow(
      "queue is full",
    );
    (release as unknown as () => void)();
    await vi.waitFor(() => {
      expect(queue.pendingCount()).toBe(0);
    });
    (release as unknown as () => void)();
    await queue.drain();
    const third = await queue.enqueue("send", null, { idempotencyKey: "third" });
    expect(third.kind).toBe("enqueued");
    (release as unknown as () => void)();
    await queue.drain();
  });

  it("admits one of two concurrent enqueues with the same key", async () => {
    const queue = createMemoryJobQueue({ ctx: () => null, jobs: noticeJobs(() => {}) });
    const results = await Promise.all([
      queue.enqueue("send", { noticeId: "n1" }, { delayMs: 20, idempotencyKey: "k" }),
      queue.enqueue("send", { noticeId: "n1" }, { delayMs: 20, idempotencyKey: "k" }),
    ]);
    expect(results.map((result) => result.kind).toSorted()).toEqual(["duplicate", "enqueued"]);
    await queue.drain();
  });

  it("runs the handler twice when the pending lease expires before execution", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
      const seen: string[] = [],
        queue = createMemoryJobQueue({
          ctx: () => null,
          jobs: noticeJobs((entry) => seen.push(entry), {
            retainCompletedMs: 0,
            retainPendingMs: 1000,
          }),
        });
      await queue.enqueue("send", { noticeId: "n1" }, { delayMs: 10_000, idempotencyKey: "k" });
      vi.setSystemTime(new Date("2026-12-20T00:00:02Z"));
      const second = await queue.enqueue(
        "send",
        { noticeId: "n1" },
        { delayMs: 10_000, idempotencyKey: "k" },
      );
      expect(second.kind).toBe("enqueued");
      await vi.advanceTimersByTimeAsync(20_000);
      await queue.drain();
      expect(seen).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
