import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
  type JobDedupeStore,
} from "./jobs.ts";

const at = new Date("2026-12-15T11:00:00Z");

function scheduleOf(jobs: { schedules: readonly unknown[] }) {
  return jobs.schedules[0] as never;
}

describe("memory settlement failure containment", () => {
  it("contains store failures while settling completed and dead occurrences", async () => {
    const inner = createMemoryJobDedupeStore();
    let fail = false;
    const store: JobDedupeStore = {
      scope: "process",
      claim: async (key, record, now) => inner.claim(key, record, now),
      complete: async (...args) => {
        if (fail) {
          throw new Error("complete failed");
        }
        return inner.complete(...args);
      },
      peek: async (key, now) => inner.peek(key, now),
      release: async (...args) => {
        if (fail) {
          throw new Error("release failed");
        }
        return inner.release(...args);
      },
    };
    const done: string[] = [];
    const jobs = defineJobs({
      dedupeStore: store,
      jobs: {
        tick: {
          handler: () => {
            done.push("ran");
          },
          idempotency: {
            onPayloadMismatch: "reject" as const,
            retainCompletedMs: 60_000,
            retainPendingMs: 60_000,
            scope: "job" as const,
          },
          maxAttempts: 1,
          payload: v.null(),
        },
      },
      schedules: [{ cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" }],
    });
    const queue = createMemoryJobQueue({ ctx: () => ({ done }), jobs });
    fail = true;
    await fireScheduledOccurrence({
      ctx: { done, jobQueue: queue },
      jobs,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    });
    await queue.drain();
    expect(done).toEqual(["ran"]);
  });

  it("contains release failures while settling a duplicate or full occurrence", async () => {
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
    const jobs = defineJobs({
      dedupeStore: store,
      jobs: {
        send: {
          handler: () => {},
          idempotency: {
            onPayloadMismatch: "reject" as const,
            retainCompletedMs: 60_000,
            retainPendingMs: 60_000,
            scope: "job" as const,
          },
          payload: v.null(),
        },
        tick: { handler: () => {}, payload: v.null() },
      },
      schedules: [{ cron: "0 * * * *", id: "hourly", job: "send", payload: null, timeZone: "UTC" }],
    });
    const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs, maxPending: 1 });
    const occurrenceId = `hourly@${at.toISOString()}`;
    await queue.enqueue("send", null, { delayMs: 60_000, idempotencyKey: occurrenceId });
    await expect(
      queue.enqueueOccurrence({
        idempotencyKey: occurrenceId,
        job: "send",
        occurrenceId,
        payload: null,
        schedule: scheduleOf(jobs),
        scheduledAt: at,
      }),
    ).resolves.toEqual({ kind: "duplicate" });
    const later = new Date("2026-12-15T12:00:00Z");
    await expect(
      queue.enqueueOccurrence({
        idempotencyKey: `hourly@${later.toISOString()}`,
        job: "send",
        occurrenceId: `hourly@${later.toISOString()}`,
        payload: null,
        schedule: scheduleOf(jobs),
        scheduledAt: later,
      }),
    ).rejects.toThrow("memory job queue is full");
  });
});

describe("memory store claim race and overlap settlement", () => {
  it("reports a duplicate when the store claim loses a race", async () => {
    const inner = createMemoryJobDedupeStore();
    const store: JobDedupeStore = {
      scope: "process",
      claim: async (key, record, now) => inner.claim(key, record, now),
      complete: async (...args) => inner.complete(...args),
      peek: async () => null,
      release: async (...args) => inner.release(...args),
    };
    const jobs = defineJobs({
      dedupeStore: store,
      jobs: {
        send: {
          handler: () => {},
          idempotency: {
            onPayloadMismatch: "reject" as const,
            retainCompletedMs: 60_000,
            retainPendingMs: 60_000,
            scope: "job" as const,
          },
          payload: v.null(),
        },
      },
    });
    const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs });
    await queue.enqueue("send", null, { delayMs: 60_000, idempotencyKey: "k" });
    await expect(
      queue.enqueue("send", null, { delayMs: 60_000, idempotencyKey: "k" }),
    ).resolves.toMatchObject({ idempotencyKey: "k", kind: "duplicate" });
  });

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
    const jobs = defineJobs({
      dedupeStore: store,
      jobs: {
        send: {
          handler: () => {},
          idempotency: {
            onPayloadMismatch: "reject" as const,
            retainCompletedMs: 60_000,
            retainPendingMs: 60_000,
            scope: "job" as const,
          },
          payload: v.null(),
        },
      },
      schedules: [
        {
          cron: "0 * * * *",
          id: "hourly",
          job: "send",
          overlap: "skip",
          payload: null,
          timeZone: "UTC",
        },
      ],
    });
    const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs });
    const occurrenceId = `hourly@${at.toISOString()}`;
    await queue.enqueue("send", null, { delayMs: 60_000, idempotencyKey: occurrenceId });
    await expect(
      queue.enqueueOccurrence({
        idempotencyKey: occurrenceId,
        job: "send",
        occurrenceId,
        payload: null,
        schedule: scheduleOf(jobs),
        scheduledAt: at,
      }),
    ).resolves.toEqual({ kind: "duplicate" });
  });
});
