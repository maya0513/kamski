import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
  type JobQueue,
} from "./jobs.ts";

interface Ctx {
  done: string[];
  jobQueue?: unknown;
}

const at = new Date("2026-12-15T11:00:00Z");

function scheduleOf(jobs: { schedules: readonly unknown[] }) {
  return jobs.schedules[0] as never;
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  const state = { resolve: (): void => {} },
    promise = new Promise<void>((res) => {
      state.resolve = res;
    });
  return {
    promise,
    resolve: () => {
      state.resolve();
    },
  };
}

describe("scheduled occurrence enqueue delivery", () => {
  it("retries a scheduled job through the queue with its declared attempts", async () => {
    const ctx: Ctx = { done: [] };
    let attempts = 0;
    const jobs = defineJobs({
        jobs: {
          flaky: {
            handler: (c: Ctx, _payload, job) => {
              attempts += 1;
              if (attempts < 3) {
                throw new Error("not yet");
              }
              c.done.push(`${job.attempt}:${job.scheduleId}:${job.scheduledAt?.toISOString()}`);
            },
            maxAttempts: 3,
            payload: v.null(),
            retryDelayMs: 1,
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "flaky", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs);
    const result = await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule,
      scheduledAt: at,
    });
    expect(result).toEqual({
      kind: "enqueued",
      occurrenceId: "hourly@2026-12-15T11:00:00.000Z",
      scheduleId: "hourly",
      scheduledAt: at,
    });
    await queue.drain();
    expect(ctx.done).toEqual(["3:hourly:2026-12-15T11:00:00.000Z"]);
    expect(queue.deadLetters()).toEqual([]);
  });

  it("deduplicates the same occurrence while pending and after completion", async () => {
    const ctx: Ctx = { done: [] },
      gate = deferred(),
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: async (c: Ctx) => {
              await gate.promise;
              c.done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs),
      fire = async () =>
        fireScheduledOccurrence({
          ctx: { ...ctx, jobQueue: queue },
          jobs,
          schedule,
          scheduledAt: at,
        });
    expect((await fire()).kind).toBe("enqueued");
    expect((await fire()).kind).toBe("duplicate");
    gate.resolve();
    await queue.drain();
    expect((await fire()).kind).toBe("duplicate");
    expect(ctx.done).toEqual(["ran"]);
  });
});

describe("scheduled occurrence overlap", () => {
  it("skips an overlapping occurrence only when the schedule declares skip", async () => {
    const ctx: Ctx = { done: [] },
      gate = deferred();
    const make = (overlap: "allow" | "skip") => {
      const jobs = defineJobs({
          jobs: {
            tick: {
              handler: async (c: Ctx) => {
                await gate.promise;
                c.done.push("ran");
              },
              payload: v.null(),
            },
          },
          schedules: [
            {
              cron: "* * * * *",
              id: "minutely",
              job: "tick",
              overlap,
              payload: null,
              timeZone: "UTC",
            },
          ],
        }),
        queue = createMemoryJobQueue({ concurrency: 2, ctx: () => ctx, jobs });
      return {
        jobs,
        queue,
        schedule: scheduleOf(jobs),
      };
    };
    const skipping = make("skip");
    const fireSkip = async (minute: number) =>
      fireScheduledOccurrence({
        ctx: { ...ctx, jobQueue: skipping.queue },
        jobs: skipping.jobs,
        schedule: skipping.schedule,
        scheduledAt: new Date(at.getTime() + minute * 60_000),
      });
    expect((await fireSkip(0)).kind).toBe("enqueued");
    expect((await fireSkip(1)).kind).toBe("skipped-overlap");
    gate.resolve();
    await skipping.queue.drain();
    expect((await fireSkip(2)).kind).toBe("enqueued");
    await skipping.queue.drain();
    const allowing = make("allow");
    const fireAllow = async (minute: number) =>
      fireScheduledOccurrence({
        ctx: { ...ctx, jobQueue: allowing.queue },
        jobs: allowing.jobs,
        schedule: allowing.schedule,
        scheduledAt: new Date(at.getTime() + minute * 60_000),
      });
    expect((await fireAllow(0)).kind).toBe("enqueued");
    expect((await fireAllow(1)).kind).toBe("enqueued");
    await allowing.queue.drain();
    expect(ctx.done).toHaveLength(4);
  });

  it("requires the ctx jobQueue contract field for enqueue delivery", async () => {
    const jobs = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", job: "tick", payload: null, timeZone: "UTC" }],
    });
    await expect(
      fireScheduledOccurrence({
        ctx: { done: [] },
        jobs,
        schedule: scheduleOf(jobs),
        scheduledAt: at,
      }),
    ).rejects.toThrow("ctx has no jobQueue");
  });
});

describe("scheduled occurrence custom producers", () => {
  it("enqueues through a custom producer with the occurrence identity", async () => {
    const calls: unknown[] = [];
    let duplicate = false;
    const jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
        jobs: {
          send: {
            handler: () => {},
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
          {
            cron: "0 * * * *",
            id: "hourly",
            job: "send",
            overlap: "skip",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      queue: JobQueue<{ send: null }> = {
        delayPolicy: { maxDelayMs: 0, rounding: "exact" },
        enqueue: async (name, payload, options) => {
          calls.push({ name, options, payload });
          return duplicate
            ? { id: "original", idempotencyKey: options?.idempotencyKey ?? "", kind: "duplicate" }
            : { effectiveDelayMs: 0, id: options?.id ?? "", kind: "enqueued" };
        },
      },
      schedule = scheduleOf(jobs);
    const first = await fireScheduledOccurrence({
      ctx: {},
      jobs,
      queue,
      schedule,
      scheduledAt: at,
    });
    expect(first.kind).toBe("enqueued");
    expect(calls).toEqual([
      {
        name: "send",
        options: {
          id: "hourly@2026-12-15T11:00:00.000Z",
          idempotencyKey: "hourly@2026-12-15T11:00:00.000Z",
        },
        payload: null,
      },
    ]);
    const overlapped = await fireScheduledOccurrence({
      ctx: {},
      jobs,
      queue,
      schedule,
      scheduledAt: new Date(at.getTime() + 3_600_000),
    });
    expect(overlapped.kind).toBe("skipped-overlap");
    duplicate = true;
    const store = jobs.dedupeStore as { release(key: string, id: string): Promise<void> };
    await store.release("schedule\0hourly\0active", first.occurrenceId);
    const dup = await fireScheduledOccurrence({
      ctx: {},
      jobs,
      queue,
      schedule,
      scheduledAt: new Date(at.getTime() + 7_200_000),
    });
    expect(dup.kind).toBe("duplicate");
  });

  it("releases schedule claims when enqueue fails so the occurrence can fire again", async () => {
    let fail = true;
    const jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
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
      queue: JobQueue<{ tick: null }> = {
        delayPolicy: { maxDelayMs: 0, rounding: "exact" },
        enqueue: async (_name, _payload, options) => {
          if (fail) {
            throw new Error("producer unavailable");
          }
          return { effectiveDelayMs: 0, id: options?.id ?? "", kind: "enqueued" };
        },
      },
      schedule = scheduleOf(jobs);
    await expect(
      fireScheduledOccurrence({ ctx: {}, jobs, queue, schedule, scheduledAt: at }),
    ).rejects.toThrow("producer unavailable");
    fail = false;
    const retry = await fireScheduledOccurrence({
      ctx: {},
      jobs,
      queue,
      schedule,
      scheduledAt: at,
    });
    expect(retry.kind).toBe("enqueued");
  });
});
