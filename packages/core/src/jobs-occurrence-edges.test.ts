import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import { isResolvedJobSchedule } from "./job-schedule.ts";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
  type JobDedupeStore,
} from "./jobs.ts";
import { createQueueProducer } from "./jobs-cloudflare.ts";
import { startJobSchedules } from "./jobs-node.ts";

interface Ctx {
  done: string[];
  jobQueue?: unknown;
}

const at = new Date("2026-12-15T11:00:00Z");

function scheduleOf(jobs: { schedules: readonly unknown[] }) {
  return jobs.schedules[0] as never;
}

function failingReleaseStore(): JobDedupeStore {
  const inner = createMemoryJobDedupeStore();
  return {
    scope: "process",
    claim: async (key, record, now) => inner.claim(key, record, now),
    complete: async (...args) => inner.complete(...args),
    peek: async (key, now) => inner.peek(key, now),
    release: async () => {
      throw new Error("release failed");
    },
  };
}

describe("occurrence failure edges", () => {
  it("propagates the handler error when releasing a direct claim fails", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        dedupeStore: failingReleaseStore(),
        jobs: {
          tick: {
            handler: () => {
              throw new TypeError("handler failed");
            },
            payload: v.null(),
          },
        },
        schedules: [
          {
            cron: "0 * * * *",
            delivery: "direct",
            id: "hourly",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
    await expect(
      fireScheduledOccurrence({ ctx, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).rejects.toThrow("handler failed");
  });

  it("propagates the enqueue error when releasing claims fails", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        dedupeStore: failingReleaseStore(),
        jobs: { tick: { handler: () => {}, payload: v.null() } },
        schedules: [
          {
            cron: "0 * * * *",
            id: "hourly",
            job: "tick",
            overlap: "skip",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      queue = {
        delayPolicy: { maxDelayMs: 0, rounding: "exact" as const },
        enqueue: async () => {
          throw new Error("queue unavailable");
        },
      };
    await expect(
      fireScheduledOccurrence({
        ctx: { ...ctx, jobQueue: queue },
        jobs,
        schedule: scheduleOf(jobs),
        scheduledAt: at,
      }),
    ).rejects.toThrow("queue unavailable");
  });

  it("rejects an occurrence without a queue on a non-object ctx", async () => {
    const jobs = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" }],
    });
    await expect(
      fireScheduledOccurrence({
        ctx: null,
        jobs,
        schedule: scheduleOf(jobs),
        scheduledAt: at,
      }),
    ).rejects.toThrow("ctx.jobQueue");
  });
});

describe("occurrence transport edges", () => {
  it("enqueues an idempotent occurrence through the memory queue once", async () => {
    const ctx: Ctx = { done: [] },
      store = createMemoryJobDedupeStore(),
      jobs = defineJobs({
        dedupeStore: store,
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            idempotency: {
              onPayloadMismatch: "reject",
              retainCompletedMs: 60_000,
              retainPendingMs: 60_000,
              scope: "job",
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs);
    await queue.enqueue("tick", null, {
      idempotencyKey: "hourly@2026-12-15T11:00:00.000Z",
    });
    const fired = await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule,
      scheduledAt: at,
    });
    await queue.drain();
    expect(fired.kind).toBe("duplicate");
    expect(ctx.done).toEqual(["ran"]);
  });

  it("sends a non-idempotent occurrence through the Cloudflare producer", async () => {
    const sent: unknown[] = [],
      jobs = defineJobs({
        jobs: { tick: { handler: () => {}, payload: v.null() } },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createQueueProducer(
        {
          send: async (body: unknown) => {
            sent.push(body);
          },
        },
        jobs,
      ),
      ctx: Ctx = { done: [] };
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    });
    expect(sent).toEqual([
      {
        id: "hourly@2026-12-15T11:00:00.000Z",
        name: "tick",
        occurrence: { scheduleId: "hourly", scheduledTime: at.getTime() },
        payload: null,
      },
    ]);
  });

  it("dead-letters a manually enqueued job with null schedule fields", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          hopeless: {
            handler: () => {
              throw new TypeError("always");
            },
            maxAttempts: 1,
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    await queue.enqueue("hopeless", null, { id: "manual" });
    await queue.drain();
    expect(queue.deadLetters()).toEqual([
      {
        attempts: 1,
        deadAt: expect.any(String),
        errorName: "TypeError",
        id: "manual",
        idempotencyKey: null,
        name: "hopeless",
        payload: null,
        scheduleId: null,
        scheduledAt: null,
      },
    ]);
  });
});

describe("resolved schedule shape", () => {
  it("accepts only the resolved schedule shape", () => {
    const resolved = {
      catchUp: "skip",
      cron: "0 * * * *",
      delivery: "enqueue",
      id: "hourly",
      job: "tick",
      overlap: "allow",
      payload: null,
      timeZone: "UTC",
    };
    expect(isResolvedJobSchedule(resolved)).toBe(true);
    expect(isResolvedJobSchedule(null)).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, id: 1 })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, cron: 1 })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, job: 1 })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, timeZone: "Asia/Tokyo" })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, delivery: "later" })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, overlap: "queue" })).toBe(false);
    expect(isResolvedJobSchedule({ ...resolved, catchUp: "all" })).toBe(false);
  });
});

describe("node schedule runner stop", () => {
  it("does not fire a timer that expires after stop", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [
          {
            cron: "* * * * *",
            delivery: "direct",
            id: "minutely",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const runner = startJobSchedules({ ctx: async () => ctx, jobs });
      runner.stop();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(ctx.done).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
