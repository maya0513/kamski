import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
} from "./jobs.ts";
import { handleQueueBatch } from "./jobs-cloudflare.ts";
import { startJobSchedules } from "./jobs-node.ts";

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

describe("scheduled occurrence identity across processes", () => {
  it("deduplicates and overlap-skips through a shared dedupe store", async () => {
    const ctx: Ctx = { done: [] },
      gate = deferred(),
      jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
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
            overlap: "skip",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      first = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      second = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs),
      fire = async (queue: typeof first, minute: number) =>
        fireScheduledOccurrence({
          ctx: { ...ctx, jobQueue: queue },
          jobs,
          schedule,
          scheduledAt: new Date(at.getTime() + minute * 60_000),
        });
    expect((await fire(first, 0)).kind).toBe("enqueued");
    expect((await fire(second, 0)).kind).toBe("duplicate");
    expect((await fire(second, 1)).kind).toBe("skipped-overlap");
    gate.resolve();
    await first.drain();
    expect((await fire(second, 0)).kind).toBe("duplicate");
    expect((await fire(second, 2)).kind).toBe("enqueued");
    await second.drain();
    expect(ctx.done).toEqual(["ran", "ran"]);
  });

  it("fires in every process without a dedupe store", async () => {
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
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      first = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      second = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs);
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: first },
      jobs,
      schedule,
      scheduledAt: at,
    });
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: second },
      jobs,
      schedule,
      scheduledAt: at,
    });
    await Promise.all([first.drain(), second.drain()]);
    expect(ctx.done).toEqual(["ran", "ran"]);
  });

  it("releases the occurrence after a dead letter so it can fire again", async () => {
    const ctx: Ctx = { done: [] };
    let fail = true;
    const jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              if (fail) {
                throw new TypeError("always");
              }
              c.done.push("ran");
            },
            maxAttempts: 1,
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
    await fire();
    await queue.drain();
    expect(queue.deadLetters()).toEqual([
      {
        attempts: 1,
        deadAt: expect.any(String),
        errorName: "TypeError",
        id: "hourly@2026-12-15T11:00:00.000Z",
        idempotencyKey: null,
        name: "tick",
        payload: null,
        scheduleId: "hourly",
        scheduledAt: "2026-12-15T11:00:00.000Z",
      },
    ]);
    fail = false;
    expect((await fire()).kind).toBe("enqueued");
    await queue.drain();
    expect(ctx.done).toEqual(["ran"]);
  });
});

describe("scheduled occurrence direct delivery", () => {
  it("runs once, deduplicates, overlap-skips, and waits for the next tick on failure", async () => {
    const ctx: Ctx = { done: [] },
      gate = deferred();
    let fail = false;
    const jobs = defineJobs({
        jobs: {
          tick: {
            handler: async (c: Ctx, _payload, job) => {
              if (fail) {
                throw new Error("boom");
              }
              await gate.promise;
              c.done.push(`${job.id}:${job.scheduleId}`);
            },
            maxAttempts: 1,
            payload: v.null(),
          },
        },
        schedules: [
          {
            cron: "* * * * *",
            delivery: "direct",
            id: "minutely",
            job: "tick",
            overlap: "skip",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      schedule = scheduleOf(jobs),
      fire = async (minute: number) =>
        fireScheduledOccurrence({
          ctx,
          jobs,
          schedule,
          scheduledAt: new Date(at.getTime() + minute * 60_000),
        });
    const running = fire(0);
    await vi.waitFor(() => {
      expect(ctx.done).toEqual([]);
    });
    expect((await fire(0)).kind).toBe("duplicate");
    expect((await fire(1)).kind).toBe("skipped-overlap");
    gate.resolve();
    expect((await running).kind).toBe("ran");
    expect((await fire(0)).kind).toBe("duplicate");
    fail = true;
    await expect(fire(2)).rejects.toThrow("boom");
    fail = false;
    expect((await fire(2)).kind).toBe("ran");
    expect(ctx.done).toEqual([
      "minutely@2026-12-15T11:00:00.000Z:minutely",
      "minutely@2026-12-15T11:02:00.000Z:minutely",
    ]);
  });
});

describe("node schedule catch-up", () => {
  it("skips missed occurrences by default and fires the latest when declared", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T11:30:00Z"));
      const ctx: Ctx = { done: [] },
        jobs = defineJobs({
          jobs: {
            hourly: {
              handler: (c: Ctx, _payload, job) => {
                c.done.push(`hourly:${job.scheduledAt?.toISOString()}`);
              },
              maxAttempts: 1,
              payload: v.null(),
            },
            latest: {
              handler: (c: Ctx, _payload, job) => {
                c.done.push(`latest:${job.scheduledAt?.toISOString()}`);
              },
              maxAttempts: 1,
              payload: v.null(),
            },
          },
          schedules: [
            {
              cron: "0 * * * *",
              delivery: "direct",
              id: "hourly",
              job: "hourly",
              payload: null,
              timeZone: "UTC",
            },
            {
              catchUp: "latest",
              cron: "0 * * * *",
              delivery: "direct",
              id: "latest",
              job: "latest",
              payload: null,
              timeZone: "UTC",
            },
          ],
        }),
        runner = startJobSchedules({ ctx: () => ctx, jobs });
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.done).toEqual(["latest:2026-12-15T11:00:00.000Z"]);
      expect(runner.nextRuns()).toEqual([
        { cron: "0 * * * *", id: "hourly", job: "hourly", next: new Date("2026-12-15T12:00:00Z") },
        { cron: "0 * * * *", id: "latest", job: "latest", next: new Date("2026-12-15T12:00:00Z") },
      ]);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(ctx.done.toSorted()).toEqual([
        "hourly:2026-12-15T12:00:00.000Z",
        "latest:2026-12-15T11:00:00.000Z",
        "latest:2026-12-15T12:00:00.000Z",
      ]);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("cloudflare occurrence envelope", () => {
  it("passes occurrence identity to the handler and rejects malformed occurrences", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: (c: Ctx, _payload, job) => {
              c.done.push(`${job.scheduleId}:${job.scheduledAt?.toISOString()}:${job.id}`);
            },
            payload: v.null(),
          },
        },
      }),
      events: string[] = [],
      dead: unknown[] = [],
      errors: unknown[] = [],
      message = (body: unknown) => ({
        ack: () => events.push("ack"),
        attempts: 1,
        body,
        retry: () => events.push("retry"),
      });
    await handleQueueBatch({
      batch: {
        messages: [
          message({
            id: "hourly@2026-12-15T11:00:00.000Z",
            name: "tick",
            occurrence: { scheduleId: "hourly", scheduledTime: at.getTime() },
            payload: null,
          }),
          message({ name: "tick", occurrence: "hourly", payload: null }),
          message({
            name: "tick",
            occurrence: { scheduleId: "hourly", scheduledTime: -1 },
            payload: null,
          }),
          message({
            name: "tick",
            occurrence: { extra: 1, scheduleId: "hourly", scheduledTime: at.getTime() },
            payload: null,
          }),
        ],
        queue: "jobs",
      },
      ctx: () => ctx,
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(dead).toHaveLength(3);
    expect(ctx.done).toEqual(["hourly:2026-12-15T11:00:00.000Z:hourly@2026-12-15T11:00:00.000Z"]);
    expect(events).toEqual(["ack", "ack", "ack", "ack"]);
    expect(errors).toHaveLength(3);
    expect((errors[0] as Error).message).toContain("occurrence must declare");
  });

  it("does not share the schedule payload with handlers across occurrences", async () => {
    const seen: string[] = [],
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: (_ctx: Ctx, payload) => {
              seen.push(payload.name);
              payload.name = "mutated";
            },
            payload: v.object({ name: v.string() }),
          },
        },
        schedules: [
          {
            cron: "0 * * * *",
            id: "hourly",
            job: "greet",
            payload: { name: "hourly" },
            timeZone: "UTC",
          },
        ],
      }),
      ctx: Ctx = { done: [] },
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      schedule = scheduleOf(jobs);
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule,
      scheduledAt: at,
    });
    await queue.drain();
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule,
      scheduledAt: new Date(at.getTime() + 3_600_000),
    });
    await queue.drain();
    expect(seen).toEqual(["hourly", "hourly"]);
  });
});
