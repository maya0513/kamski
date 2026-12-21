import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryJobDedupeStore,
  defineJobs,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./jobs.ts";
import {
  createQueueProducer,
  handleQueueBatch,
  handleScheduled,
  type QueueMessageLike,
} from "./jobs-cloudflare.ts";

const policy: JobIdempotencyPolicy = {
  onPayloadMismatch: "reject",
  retainCompletedMs: 60_000,
  retainPendingMs: 60_000,
  scope: "job",
};

function makeJobs(handler: () => void, dedupeStore?: JobDedupeStore, maxAttempts = 1) {
  return defineJobs({
    ...(dedupeStore === undefined ? {} : { dedupeStore }),
    jobs: {
      send: {
        handler,
        idempotency: policy,
        maxAttempts,
        payload: v.object({ noticeId: v.string() }),
        retryDelayMs: 1,
      },
      tick: { handler: () => {}, payload: v.null() },
    },
    schedules: [{ cron: "0 * * * *", job: "tick", payload: null, timeZone: "UTC" }],
  });
}

function message(body: unknown, events: string[], attempts = 1): QueueMessageLike {
  return {
    ack: () => events.push("ack"),
    attempts,
    body,
    retry: () => events.push("retry"),
  };
}

describe("cloudflare idempotency", () => {
  it("refuses a producer and a consumer without a dedupe store", async () => {
    const jobs = makeJobs(() => {});
    expect(() => createQueueProducer({ send: async () => {} }, jobs)).toThrow(
      "without a dedupe store",
    );
    await expect(
      handleQueueBatch({ batch: { messages: [], queue: "jobs" }, ctx: () => null, jobs }),
    ).rejects.toThrow("without a dedupe store");
    const plain = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } }),
      producer = createQueueProducer({ send: async () => {} }, plain);
    await expect(producer.enqueue("tick", null, { idempotencyKey: "k" })).rejects.toThrow(
      "does not declare idempotency",
    );
  });

  it("claims before sending and drops producer duplicates", async () => {
    const sent: unknown[] = [],
      jobs = makeJobs(() => {}, createMemoryJobDedupeStore()),
      producer = createQueueProducer(
        {
          send: async (body) => {
            sent.push(body);
          },
        },
        jobs,
      );
    const first = await producer.enqueue(
        "send",
        { noticeId: "n1" },
        { id: "corr-1", idempotencyKey: "k" },
      ),
      duplicate = await producer.enqueue(
        "send",
        { noticeId: "n1" },
        { id: "corr-2", idempotencyKey: "k" },
      );
    expect(first).toEqual({ effectiveDelayMs: 0, id: "corr-1", kind: "enqueued" });
    expect(duplicate).toEqual({ id: "corr-1", idempotencyKey: "k", kind: "duplicate" });
    expect(sent).toEqual([
      { id: "corr-1", idempotencyKey: "k", name: "send", payload: { noticeId: "n1" } },
    ]);
    await expect(producer.enqueue("send", { noticeId: "n1" })).rejects.toThrow(
      "enqueue must supply idempotencyKey",
    );
  });

  it("releases the claim when sending fails", async () => {
    let failSend = true;
    const jobs = makeJobs(() => {}, createMemoryJobDedupeStore()),
      producer = createQueueProducer(
        {
          send: async () => {
            if (failSend) {
              throw new Error("queue unavailable");
            }
          },
        },
        jobs,
      );
    await expect(
      producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" }),
    ).rejects.toThrow("queue unavailable");
    failSend = false;
    const retry = await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" });
    expect(retry.kind).toBe("enqueued");
    const plain = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } }),
      plainProducer = createQueueProducer(
        {
          send: async () => {
            throw new Error("queue unavailable");
          },
        },
        plain,
      );
    await expect(plainProducer.enqueue("tick", null)).rejects.toThrow("queue unavailable");
  });

  it("surfaces the send failure even when releasing the claim fails", async () => {
    const store = createMemoryJobDedupeStore(),
      broken: JobDedupeStore = {
        ...store,
        release: async () => {
          throw new Error("store unavailable");
        },
      },
      jobs = makeJobs(() => {}, broken),
      producer = createQueueProducer(
        {
          send: async () => {
            throw new Error("queue unavailable");
          },
        },
        jobs,
      );
    await expect(
      producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" }),
    ).rejects.toThrow("queue unavailable");
  });
});

describe("cloudflare idempotency retention", () => {
  it("retains the key after consumer success and releases it on dead letter", async () => {
    const store = createMemoryJobDedupeStore();
    let fail = false;
    const jobs = makeJobs(() => {
        if (fail) {
          throw new Error("down");
        }
      }, store),
      sent: unknown[] = [],
      producer = createQueueProducer(
        {
          send: async (body) => {
            sent.push(body);
          },
        },
        jobs,
      ),
      events: string[] = [],
      dead: unknown[] = [];
    await producer.enqueue("send", { noticeId: "n1" }, { id: "corr-1", idempotencyKey: "k" });
    await handleQueueBatch({
      batch: { messages: [message(sent[0], events)], queue: "jobs" },
      ctx: () => null,
      jobs,
    });
    const duplicate = await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" });
    expect(duplicate).toEqual({ id: "corr-1", idempotencyKey: "k", kind: "duplicate" });
    fail = true;
    await producer.enqueue("send", { noticeId: "n2" }, { id: "corr-2", idempotencyKey: "k2" });
    const errors: unknown[] = [];
    await handleQueueBatch({
      batch: { messages: [message(sent[1], events)], queue: "jobs" },
      ctx: () => null,
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(errors).toHaveLength(1);
    expect(dead).toEqual([sent[1]]);
    const again = await producer.enqueue("send", { noticeId: "n2" }, { idempotencyKey: "k2" });
    expect(again.kind).toBe("enqueued");
    expect(events).toEqual(["ack", "ack"]);
  });

  it("releases the key when the payload fails validation in the consumer", async () => {
    const store = createMemoryJobDedupeStore(),
      jobs = makeJobs(() => {}, store),
      producer = createQueueProducer({ send: async () => {} }, jobs),
      events: string[] = [],
      dead: unknown[] = [],
      errors: unknown[] = [];
    await producer.enqueue("send", { noticeId: "n1" }, { id: "corr", idempotencyKey: "k" });
    await handleQueueBatch({
      batch: {
        messages: [
          message(
            { id: "corr", idempotencyKey: "k", name: "send", payload: { noticeId: 42 } },
            events,
          ),
        ],
        queue: "jobs",
      },
      ctx: () => null,
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(events).toEqual(["ack"]);
    expect(dead).toEqual([
      { id: "corr", idempotencyKey: "k", name: "send", payload: { noticeId: 42 } },
    ]);
    expect(errors).toHaveLength(1);
    const again = await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: "k" });
    expect(again.kind).toBe("enqueued");
  });
});

describe("cloudflare idempotency consumer", () => {
  it("preserves envelope key defects as dead letters without running the handler", async () => {
    let calls = 0;
    const jobs = makeJobs(() => {
        calls += 1;
      }, createMemoryJobDedupeStore()),
      events: string[] = [],
      dead: unknown[] = [],
      errors: unknown[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          message({ name: "send", payload: { noticeId: "n1" } }, events),
          message({ idempotencyKey: "k", name: "tick", payload: null }, events),
          message({ idempotencyKey: "", name: "send", payload: { noticeId: "n1" } }, events),
          message({ idempotencyKey: 42, name: "send", payload: { noticeId: "n1" } }, events),
          message(
            { idempotencyKey: "k".repeat(513), name: "send", payload: { noticeId: "n1" } },
            events,
          ),
        ],
        queue: "jobs",
      },
      ctx: () => null,
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(calls).toBe(0);
    expect(dead).toHaveLength(5);
    expect(events).toEqual(["ack", "ack", "ack", "ack", "ack"]);
    const messages = errors.map((error) => (error as Error).message).join("\n");
    expect(messages).toContain("must carry idempotencyKey");
    expect(messages).toContain("does not declare idempotency");
    expect(messages).toContain("idempotencyKey must be a non-empty string");
  });

  it("runs the handler again on redelivery, so handlers must stay idempotent", async () => {
    let calls = 0;
    const jobs = makeJobs(
        () => {
          calls += 1;
        },
        createMemoryJobDedupeStore(),
        3,
      ),
      events: string[] = [],
      body = { id: "corr", idempotencyKey: "k", name: "send", payload: { noticeId: "n1" } };
    await handleQueueBatch({
      batch: { messages: [message(body, events), message(body, events, 2)], queue: "jobs" },
      ctx: () => null,
      jobs,
    });
    expect(calls).toBe(2);
    expect(events).toEqual(["ack", "ack"]);
  });

  it("reports dedupe store failures after completion and still acks", async () => {
    const store = createMemoryJobDedupeStore(),
      broken: JobDedupeStore = {
        ...store,
        complete: async () => {
          throw new Error("store unavailable");
        },
      },
      jobs = makeJobs(() => {}, broken),
      events: string[] = [],
      errors: unknown[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          message(
            { id: "corr", idempotencyKey: "k", name: "send", payload: { noticeId: "n1" } },
            events,
          ),
        ],
        queue: "jobs",
      },
      ctx: () => null,
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(events).toEqual(["ack"]);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("store unavailable");
  });

  it("deduplicates a scheduled occurrence by its identity", async () => {
    const sent: unknown[] = [],
      jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
        jobs: {
          send: {
            handler: () => {},
            idempotency: policy,
            payload: v.null(),
          },
        },
        schedules: [{ cron: "0 * * * *", job: "send", payload: null, timeZone: "UTC" }],
      }),
      producer = createQueueProducer(
        {
          send: async (body) => {
            sent.push(body);
          },
        },
        jobs,
      ),
      ctx = { jobQueue: producer },
      scheduledAt = new Date("2026-12-15T11:00:00Z");
    await handleScheduled({ cron: "0 * * * *", ctx: () => ctx, jobs, scheduledAt });
    await handleScheduled({ cron: "0 * * * *", ctx: () => ctx, jobs, scheduledAt });
    await handleScheduled({
      cron: "0 * * * *",
      ctx: () => ctx,
      jobs,
      scheduledAt: new Date("2026-12-15T12:00:00Z"),
    });
    expect(sent).toEqual([
      {
        id: "send:0 * * * *@2026-12-15T11:00:00.000Z",
        idempotencyKey: "send:0 * * * *@2026-12-15T11:00:00.000Z",
        name: "send",
        occurrence: { scheduleId: "send:0 * * * *", scheduledTime: scheduledAt.getTime() },
        payload: null,
      },
      {
        id: "send:0 * * * *@2026-12-15T12:00:00.000Z",
        idempotencyKey: "send:0 * * * *@2026-12-15T12:00:00.000Z",
        name: "send",
        occurrence: {
          scheduleId: "send:0 * * * *",
          scheduledTime: scheduledAt.getTime() + 3_600_000,
        },
        payload: null,
      },
    ]);
  });
});
