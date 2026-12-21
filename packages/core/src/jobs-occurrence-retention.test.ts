import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { queueBinding } from "./bindings.ts";
import { occurrenceEnqueueOf } from "./job-queue.ts";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
} from "./jobs.ts";
import { createQueueProducer } from "./jobs-cloudflare.ts";

interface Ctx {
  done: string[];
  jobQueue?: unknown;
}

const at = new Date("2026-12-15T11:00:00Z");

function scheduleOf(jobs: { schedules: readonly unknown[] }) {
  return jobs.schedules[0] as never;
}

describe("direct delivery occurrence retention", () => {
  it("deduplicates a direct occurrence through a shared dedupe store", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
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
            cron: "0 * * * *",
            delivery: "direct",
            id: "hourly",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      schedule = scheduleOf(jobs),
      first = await fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt: at }),
      second = await fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt: at });
    expect(first.kind).toBe("ran");
    expect(second.kind).toBe("duplicate");
    expect(ctx.done).toEqual(["ran"]);
  });

  it("forgets completed direct occurrences beyond the retention bound", async () => {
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
      }),
      schedule = scheduleOf(jobs);
    await Promise.all(
      Array.from({ length: 4097 }, async (_, index) =>
        fireScheduledOccurrence({
          ctx,
          jobs,
          schedule,
          scheduledAt: new Date(at.getTime() + index * 60_000),
        }),
      ),
    );
    const evicted = await fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt: at }),
      retained = await fireScheduledOccurrence({
        ctx,
        jobs,
        schedule,
        scheduledAt: new Date(at.getTime() + 4096 * 60_000),
      });
    expect(evicted.kind).toBe("ran");
    expect(retained.kind).toBe("duplicate");
    expect(ctx.done).toHaveLength(4098);
  });
});

describe("occurrence coverage edges", () => {
  it("deduplicates a direct occurrence in another process through the claim", async () => {
    const store = createMemoryJobDedupeStore(),
      declare = () =>
        defineJobs({
          dedupeStore: store,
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
              cron: "0 * * * *",
              delivery: "direct",
              id: "hourly",
              job: "tick",
              payload: null,
              timeZone: "UTC",
            },
          ],
        }),
      firstCtx: Ctx = { done: [] },
      secondCtx: Ctx = { done: [] },
      first = declare(),
      second = declare();
    await fireScheduledOccurrence({
      ctx: firstCtx,
      jobs: first,
      schedule: scheduleOf(first),
      scheduledAt: at,
    });
    const duplicate = await fireScheduledOccurrence({
      ctx: secondCtx,
      jobs: second,
      schedule: scheduleOf(second),
      scheduledAt: at,
    });
    expect(duplicate.kind).toBe("duplicate");
    expect(secondCtx.done).toEqual([]);
  });

  it("forgets completed queued occurrences beyond the retention bound", async () => {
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
        queue: { node: { concurrency: 64, maxPending: 10_000, transport: "memory" } },
        schedules: [
          { cron: "* * * * *", id: "minutely", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createMemoryJobQueue({ concurrency: 64, ctx: () => ctx, jobs, maxPending: 10_000 }),
      schedule = scheduleOf(jobs),
      fullCtx = { ...ctx, jobQueue: queue };
    await Promise.all(
      Array.from({ length: 4097 }, async (_, index) =>
        fireScheduledOccurrence({
          ctx: fullCtx,
          jobs,
          schedule,
          scheduledAt: new Date(at.getTime() + index * 60_000),
        }),
      ),
    );
    await queue.drain();
    const evicted = await fireScheduledOccurrence({
        ctx: fullCtx,
        jobs,
        schedule,
        scheduledAt: at,
      }),
      retained = await fireScheduledOccurrence({
        ctx: fullCtx,
        jobs,
        schedule,
        scheduledAt: new Date(at.getTime() + 4096 * 60_000),
      });
    await queue.drain();
    expect(evicted.kind).toBe("enqueued");
    expect(retained.kind).toBe("duplicate");
  });
});

describe("occurrence transport retention", () => {
  it("dead-letters a scheduled occurrence with its schedule identity", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          hopeless: {
            handler: () => {
              throw new TypeError("always");
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "hopeless", payload: null, timeZone: "UTC" },
        ],
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    });
    await queue.drain();
    expect(queue.deadLetters()).toEqual([
      {
        attempts: 3,
        deadAt: expect.any(String),
        errorName: "TypeError",
        id: "hourly@2026-12-15T11:00:00.000Z",
        idempotencyKey: null,
        name: "hopeless",
        payload: null,
        scheduleId: "hourly",
        scheduledAt: "2026-12-15T11:00:00.000Z",
      },
    ]);
  });

  it("sends the occurrence idempotency key through the Cloudflare producer", async () => {
    const sent: unknown[] = [],
      jobs = defineJobs({
        dedupeStore: createMemoryJobDedupeStore(),
        jobs: {
          tick: {
            handler: () => {},
            idempotency: {
              onPayloadMismatch: "reject",
              retainCompletedMs: 1000,
              retainPendingMs: 1000,
              scope: "job",
            },
            payload: v.null(),
          },
        },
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
    const fired = await fireScheduledOccurrence({
      ctx: { ...ctx, jobQueue: queue },
      jobs,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    });
    expect(fired.kind).toBe("enqueued");
    expect(sent).toEqual([
      {
        id: "hourly@2026-12-15T11:00:00.000Z",
        idempotencyKey: "hourly@2026-12-15T11:00:00.000Z",
        name: "tick",
        occurrence: { scheduleId: "hourly", scheduledTime: at.getTime() },
        payload: null,
      },
    ]);
  });

  it("rejects a missing queue binding and a non-object queue", () => {
    expect(() => queueBinding(null, "JOBS")).toThrow("the JOBS queue binding is missing");
    expect(occurrenceEnqueueOf(null)).toBeNull();
    expect(occurrenceEnqueueOf({})).toBeNull();
  });
});
