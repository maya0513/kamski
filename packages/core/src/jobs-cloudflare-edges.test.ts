import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryJobDedupeStore,
  defineJobs,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./jobs.ts";
import { createQueueProducer, handleQueueBatch, type QueueMessageLike } from "./jobs-cloudflare.ts";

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

describe("cloudflare occurrence and consumer edges", () => {
  it("reports a duplicate occurrence when the idempotency key is already claimed", async () => {
    const jobs = makeJobs(() => {}, createMemoryJobDedupeStore());
    const producer = createQueueProducer({ send: async () => {} }, jobs);
    const scheduledAt = new Date("2026-12-15T11:00:00Z");
    const occurrenceId = `tick:0 * * * *@${scheduledAt.toISOString()}`;
    await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: occurrenceId });
    const schedule = jobs.schedules[0] as never;
    await expect(
      producer.enqueueOccurrence?.({
        idempotencyKey: occurrenceId,
        job: "send",
        occurrenceId,
        payload: { noticeId: "n1" },
        schedule,
        scheduledAt,
      }),
    ).resolves.toEqual({ kind: "duplicate" });
  });

  it("releases occurrence claims when the queue send fails", async () => {
    const jobs = makeJobs(() => {}, createMemoryJobDedupeStore());
    let sends = 0;
    const producer = createQueueProducer(
      {
        send: async () => {
          sends += 1;
          if (sends === 1) {
            throw new Error("queue unavailable");
          }
        },
      },
      jobs,
    );
    const scheduledAt = new Date("2026-12-15T11:00:00Z");
    const request = {
      idempotencyKey: null,
      job: "tick",
      occurrenceId: `tick:0 * * * *@${scheduledAt.toISOString()}`,
      payload: null,
      schedule: jobs.schedules[0] as never,
      scheduledAt,
    };
    await expect(producer.enqueueOccurrence?.(request)).rejects.toThrow("queue unavailable");
    await expect(producer.enqueueOccurrence?.(request)).resolves.toEqual({ kind: "enqueued" });
  });

  it("contains a throwing onError and settles occurrences without a store", async () => {
    const events: string[] = [];
    const plain = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", job: "tick", payload: null, timeZone: "UTC" }],
    });
    await handleQueueBatch({
      batch: {
        messages: [
          message(
            {
              id: "occ-1",
              name: "tick",
              occurrence: { scheduleId: "tick:0 * * * *", scheduledTime: 0 },
              payload: null,
            },
            events,
          ),
          message({ name: "unknown", payload: null }, events),
        ],
        queue: "jobs",
      },
      ctx: () => null,
      deadLetter: { send: async () => {} },
      jobs: plain,
      onError: () => {
        throw new Error("reporter failed");
      },
    });
    expect(events).toEqual(["ack", "ack"]);
  });
});

describe("cloudflare producer edges", () => {
  it("rounds delays up to whole seconds", async () => {
    const jobs = makeJobs(() => {}, createMemoryJobDedupeStore());
    const producer = createQueueProducer({ send: async () => {} }, jobs);
    await expect(
      producer.enqueue("send", { noticeId: "n1" }, { delayMs: 1500, idempotencyKey: "k" }),
    ).resolves.toMatchObject({ effectiveDelayMs: 2000, kind: "enqueued" });
  });

  it("contains release failures while settling a duplicate or failed occurrence", async () => {
    const inner = createMemoryJobDedupeStore();
    const store: JobDedupeStore = {
      scope: "process",
      claim: async (key, record, now) => inner.claim(key, record, now),
      complete: async (...args) => inner.complete(...args),
      peek: async (key, now) => inner.peek(key, now),
      release: async () => {
        throw new Error("release failed");
      },
    };
    const jobs = makeJobs(() => {}, store);
    let sends = 0;
    const producer = createQueueProducer(
      {
        send: async () => {
          sends += 1;
          if (sends === 2) {
            throw new Error("queue unavailable");
          }
        },
      },
      jobs,
    );
    const scheduledAt = new Date("2026-12-15T11:00:00Z");
    const occurrenceId = `tick:0 * * * *@${scheduledAt.toISOString()}`;
    await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: occurrenceId });
    await expect(
      producer.enqueueOccurrence?.({
        idempotencyKey: occurrenceId,
        job: "send",
        occurrenceId,
        payload: { noticeId: "n1" },
        schedule: jobs.schedules[0] as never,
        scheduledAt,
      }),
    ).resolves.toEqual({ kind: "duplicate" });
    await expect(
      producer.enqueueOccurrence?.({
        idempotencyKey: null,
        job: "tick",
        occurrenceId: `tick:0 * * * *@${new Date("2026-12-15T12:00:00Z").toISOString()}`,
        payload: null,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T12:00:00Z"),
      }),
    ).rejects.toThrow("queue unavailable");
  });
});

describe("cloudflare overlap settlement failure", () => {
  it("contains the release failure for a duplicate overlap-skipped occurrence", async () => {
    const inner = createMemoryJobDedupeStore();
    const store: JobDedupeStore = {
      scope: "process",
      claim: async (key, record, now) => inner.claim(key, record, now),
      complete: async (...args) => inner.complete(...args),
      peek: async (key, now) => inner.peek(key, now),
      release: async () => {
        throw new Error("release failed");
      },
    };
    const jobs = makeJobs(() => {}, store);
    const producer = createQueueProducer({ send: async () => {} }, jobs);
    const scheduledAt = new Date("2026-12-15T11:00:00Z");
    const occurrenceId = `tick:0 * * * *@${scheduledAt.toISOString()}`;
    await producer.enqueue("send", { noticeId: "n1" }, { idempotencyKey: occurrenceId });
    await expect(
      producer.enqueueOccurrence?.({
        idempotencyKey: occurrenceId,
        job: "send",
        occurrenceId,
        payload: { noticeId: "n1" },
        schedule: { ...(jobs.schedules[0] as object), overlap: "skip" } as never,
        scheduledAt,
      }),
    ).resolves.toEqual({ kind: "duplicate" });
  });
});
