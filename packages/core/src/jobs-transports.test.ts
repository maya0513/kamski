import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import { queueBinding } from "./bindings.ts";
import {
  createMemoryJobQueue,
  defineJobs,
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
} from "./jobs.ts";
import {
  createQueueProducer,
  handleQueueBatch,
  handleScheduled,
  type QueueMessageLike,
} from "./jobs-cloudflare.ts";
import { startJobSchedules } from "./jobs-node.ts";

interface Ctx {
  done: string[];
}

describe("cloudflare queue seam", () => {
  it("produces messages through the binding and rejects undeclared jobs", async () => {
    const jobs = defineJobs({
        jobs: {
          greet: { handler: () => {}, payload: v.object({ name: v.string() }) },
          tick: { handler: () => {}, payload: v.null() },
        },
      }),
      sent: { body: unknown; options: { delaySeconds?: number } | undefined }[] = [],
      producer = createQueueProducer(
        {
          send: async (body, options) => {
            sent.push({ body, options });
          },
        },
        jobs,
      );
    expect(producer.delayPolicy).toEqual({ maxDelayMs: 43_200_000, rounding: "ceil-to-seconds" });
    const enqueued = await producer.enqueue("greet", { name: "maya" }, { delayMs: 1500 });
    expect(enqueued).toMatchObject({ effectiveDelayMs: 2000, kind: "enqueued" });
    const { id } = enqueued;
    expect(sent).toEqual([
      { body: { id, name: "greet", payload: { name: "maya" } }, options: { delaySeconds: 2 } },
    ]);
    await producer.enqueue("tick", null);
    expect(sent[1]).toEqual({
      body: { id: expect.any(String), name: "tick", payload: null },
      options: undefined,
    });
    await expect(producer.enqueue("nope" as never, null)).rejects.toThrow("unknown job");
    await expect(producer.enqueue("greet", { name: 42 })).rejects.toThrow(
      "does not match its declared schema",
    );
    await expect(producer.enqueue("tick", null, { delayMs: 43_200_001 })).rejects.toThrow(
      "must not exceed 43200000",
    );
    expect(sent).toHaveLength(2);
    expect(() => createQueueProducer({} as never, jobs)).toThrow("queue binding");
    expect(() => createQueueProducer({ send: async () => {} }, undefined as never)).toThrow(
      "requires the jobs declaration",
    );
    const binding = { send: async () => {} };
    expect(queueBinding({ JOBS: binding }, "JOBS")).toBe(binding);
    expect(() => queueBinding({}, "JOBS")).toThrow("defineJobs");
    expect(() => queueBinding({ JOBS: {} }, "JOBS")).toThrow("defineJobs");
  });

  it("acks, retries, and preserves poison messages as dead letters", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs({
      jobs: {
        greet: {
          handler: (c: Ctx, payload) => {
            c.done.push(payload.name);
          },
          payload: v.object({ name: v.string() }),
        },
        hopeless: {
          handler: () => {
            throw new Error("always");
          },
          maxAttempts: 2,
          payload: v.null(),
          retryDelayMs: 1500,
        },
      },
    });
    const events: string[] = [],
      dead: unknown[] = [];
    const message = (body: unknown, attempts: number): QueueMessageLike => ({
      ack: () => events.push(`ack:${attempts}`),
      attempts,
      body,
      retry: (options) => events.push(`retry:${options?.delaySeconds}`),
    });
    const errors: unknown[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          message({ id: "1", name: "greet", payload: { name: "maya" } }, 1),
          message({ name: "hopeless", payload: null }, 1),
          message({ name: "hopeless", payload: null }, 2),
          message({ name: "unknown" }, 1),
          message("garbage", 1),
          message({ id: 42, name: "greet", payload: { name: "x" } }, 1),
          message({ name: "greet", payload: { name: 42 } }, 1),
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
    expect(ctx.done).toEqual(["maya"]);
    expect(events.toSorted()).toEqual([
      "ack:1",
      "ack:1",
      "ack:1",
      "ack:1",
      "ack:1",
      "ack:2",
      "retry:2",
    ]);
    expect(dead.map((body) => JSON.stringify(body)).toSorted()).toEqual(
      [
        { name: "hopeless", payload: null },
        { name: "unknown" },
        "garbage",
        { id: 42, name: "greet", payload: { name: "x" } },
        { name: "greet", payload: { name: 42 } },
      ]
        .map((body) => JSON.stringify(body))
        .toSorted(),
    );
    expect(errors).toHaveLength(5);
    const messages = errors.map((error) => (error as Error).message).join("\n");
    expect(messages).toContain(
      "queue message does not name a declared job: declared jobs are greet, hopeless",
    );
    expect(messages).toContain("does not match its declared schema");
    expect(messages).not.toContain("garbage");
  });
});

describe("cloudflare scheduled occurrences", () => {
  it("enqueues scheduled occurrences by cron", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs({
      jobs: {
        hourly: {
          handler: (c: Ctx, _payload, job) => {
            c.done.push(`${job.scheduledAt?.toISOString() ?? "none"}:${job.scheduleId}:${job.id}`);
          },
          payload: v.null(),
        },
      },
      schedules: [{ cron: "0 * * * *", job: "hourly", payload: null, timeZone: "UTC" }],
    });
    const queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    await handleScheduled({
      cron: "0 * * * *",
      ctx: () => ({ ...ctx, jobQueue: queue }),
      jobs,
      scheduledAt: new Date("2026-12-15T11:00:00Z"),
    });
    await queue.drain();
    expect(ctx.done).toEqual([
      "2026-12-15T11:00:00.000Z:hourly:0 * * * *:hourly:0 * * * *@2026-12-15T11:00:00.000Z",
    ]);
    await expect(handleScheduled({ cron: "30 * * * *", ctx: () => ctx, jobs })).rejects.toThrow(
      "no declared schedule",
    );
  });
});

describe("node schedule runner", () => {
  it("reports next runs and stops", () => {
    const jobs = defineJobs({
      jobs: {
        hourly: { handler: () => {}, payload: v.null() },
      },
      schedules: [{ cron: "0 * * * *", job: "hourly", payload: null, timeZone: "UTC" }],
    });
    const runner = startJobSchedules({ ctx: () => ({ done: [] }), jobs });
    const [next] = runner.nextRuns();
    expect(next?.job).toBe("hourly");
    expect(next?.next.getUTCMinutes()).toBe(0);
    runner.stop();
  });

  it("fires due schedules and reports failures", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const ctx: Ctx = { done: [] };
      const failures: string[] = [];
      const jobs = defineJobs({
        jobs: {
          bad: {
            handler: () => {
              throw new Error("boom");
            },
            maxAttempts: 1,
            payload: v.null(),
          },
          hourly: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "* * * * *", job: "hourly", payload: null, timeZone: "UTC" },
          {
            cron: "* * * * *",
            delivery: "direct",
            job: "bad",
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
      const queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
      const runner = startJobSchedules({
        ctx: () => ({ ...ctx, jobQueue: queue }),
        jobs,
        onError: (_error, schedule) => failures.push(schedule.job),
      });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(ctx.done).toEqual(["ran"]);
      expect(failures).toEqual(["bad"]);
      runner.stop();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(ctx.done).toEqual(["ran"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not reschedule after stop during a run", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const ctx: Ctx = { done: [] };
      let runner: ReturnType<typeof startJobSchedules<Ctx>> | null = null;
      const jobs = defineJobs({
        jobs: {
          hourly: {
            handler: (c: Ctx) => {
              c.done.push("ran");
              runner?.stop();
            },
            maxAttempts: 1,
            payload: v.null(),
          },
        },
        schedules: [
          {
            cron: "* * * * *",
            delivery: "direct",
            job: "hourly",
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
      runner = startJobSchedules({ ctx: () => ctx, jobs });
      await vi.advanceTimersByTimeAsync(180_000);
      expect(ctx.done).toEqual(["ran"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs failures without an onError handler", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const jobs = defineJobs({
        jobs: {
          bad: {
            handler: () => {
              throw new Error("boom");
            },
            maxAttempts: 1,
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "* * * * *", delivery: "direct", job: "bad", payload: null, timeZone: "UTC" },
        ],
      });
      const runner = startJobSchedules({ ctx: () => ({ done: [] }), jobs });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(spy).toHaveBeenCalled();
      runner.stop();
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("job queue transitions", () => {
  it("retries with exponential delay, then dead-letters at the attempt bound", () => {
    const job = {
        attempt: 1,
        dedupeStoreKey: null,
        id: "j1",
        idempotencyKey: null,
        name: "send",
        payload: { to: "a" },
        runAt: 0,
        scheduleId: null,
        scheduledTime: null,
      },
      outcome = { errorName: "Error", maxAttempts: 3, now: 1000, retryDelayMs: 500 };
    expect(jobFailureTransition(job, outcome)).toEqual({
      job: { ...job, attempt: 2, runAt: 1500 },
      kind: "retry",
    });
    expect(jobFailureTransition({ ...job, attempt: 2 }, outcome)).toEqual({
      job: { ...job, attempt: 3, runAt: 2000 },
      kind: "retry",
    });
    expect(jobFailureTransition({ ...job, attempt: 3 }, outcome)).toEqual({
      kind: "dead",
      letter: {
        attempts: 3,
        deadAt: "1970-01-01T00:00:01.000Z",
        errorName: "Error",
        id: "j1",
        idempotencyKey: null,
        name: "send",
        payload: { to: "a" },
        scheduleId: null,
        scheduledAt: null,
      },
    });
    expect(jobFailureTransition({ ...job, attempt: 4 }, outcome).kind).toBe("dead");
    expect(job.attempt).toBe(1);
  });

  it("selects the first runnable job and bounds pending work", () => {
    const pending = [
      {
        attempt: 1,
        dedupeStoreKey: null,
        id: "a",
        idempotencyKey: null,
        name: "x",
        payload: null,
        runAt: 5000,
        scheduleId: null,
        scheduledTime: null,
      },
      {
        attempt: 1,
        dedupeStoreKey: null,
        id: "b",
        idempotencyKey: null,
        name: "x",
        payload: null,
        runAt: 1000,
        scheduleId: null,
        scheduledTime: null,
      },
    ];
    expect(nextRunnableJobIndex(pending, 2000)).toBe(1);
    expect(nextRunnableJobIndex(pending, 500)).toBe(-1);
    expect(jobQueueAccepts(0, 1)).toBe(true);
    expect(jobQueueAccepts(1, 1)).toBe(false);
    expect(jobQueueAccepts(2, 1)).toBe(false);
  });
});
