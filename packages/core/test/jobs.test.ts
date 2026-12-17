import { describe, expect, it, vi } from "vite-plus/test";
import { queueBinding } from "../src/bindings.ts";
import {
  assertJobsDeclaration,
  createMemoryJobQueue,
  defineJobs,
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
} from "../src/jobs.ts";
import {
  createQueueProducer,
  handleQueueBatch,
  handleScheduled,
  type QueueMessageLike,
} from "../src/jobs-cloudflare.ts";
import { startJobSchedules } from "../src/jobs-node.ts";

interface Ctx {
  done: string[];
}

describe("defineJobs", () => {
  it("declares jobs and schedules and runs handlers", async () => {
    const jobs = defineJobs<Ctx>({
      jobs: {
        greet: (ctx, payload: { name: string }, job) => {
          ctx.done.push(`${payload.name}:${job.attempt}:${job.id}`);
        },
        slow: { handler: async () => {}, maxAttempts: 5, retryDelayMs: 50 },
      },
      schedules: [{ cron: "0 * * * *", job: "greet", payload: { name: "hourly" } }],
    });
    expect(jobs.names).toEqual(["greet", "slow"]);
    expect(jobs.has("greet")).toBe(true);
    expect(jobs.has("nope")).toBe(false);
    expect(jobs.maxAttempts("greet")).toBe(3);
    expect(jobs.maxAttempts("slow")).toBe(5);
    expect(jobs.retryDelayMs("slow")).toBe(50);
    expect(jobs.schedules).toEqual([
      { cron: "0 * * * *", job: "greet", payload: { name: "hourly" } },
    ]);
    const ctx: Ctx = { done: [] };
    await jobs.run(ctx, "greet", { name: "maya" }, { id: "job-1" });
    expect(ctx.done).toEqual(["maya:1:job-1"]);
    await expect(jobs.run(ctx, "nope", null)).rejects.toThrow("unknown job");
    expect(() => jobs.maxAttempts("nope")).toThrow("unknown job");
    expect(assertJobsDeclaration(jobs)).toBe(jobs);
    expect(() => assertJobsDeclaration({})).toThrow("must be the result of defineJobs");
    expect(() => assertJobsDeclaration(null)).toThrow("must be the result of defineJobs");
  });

  it("rejects invalid declarations", () => {
    expect(() => defineJobs(null as never)).toThrow("options must be an object");
    expect(() => defineJobs({ jobs: {} })).toThrow("at least one job");
    expect(() => defineJobs({ jobs: { a: () => {} }, extra: 1 } as never)).toThrow("unknown field");
    expect(() => defineJobs({ jobs: { "1bad": () => {} } })).toThrow("must start with a letter");
    expect(() => defineJobs({ jobs: { a: 42 as never } })).toThrow("must be a handler");
    expect(() => defineJobs({ jobs: { a: { handler: () => {}, nope: 1 } as never } })).toThrow(
      "unknown field",
    );
    expect(() => defineJobs({ jobs: { a: { handler: () => {}, maxAttempts: 0 } } })).toThrow(
      "maxAttempts must be",
    );
    expect(() => defineJobs({ jobs: { a: { handler: () => {}, retryDelayMs: -1 } } })).toThrow(
      "retryDelayMs must be",
    );
    expect(() =>
      defineJobs({ jobs: { a: () => {} }, schedules: [{ cron: "0 * * * *", job: "b" }] }),
    ).toThrow("undeclared job");
    expect(() =>
      defineJobs({ jobs: { a: () => {} }, schedules: [{ cron: "bad", job: "a" }] }),
    ).toThrow("must have five fields");
    expect(() =>
      defineJobs({
        jobs: { a: () => {} },
        schedules: [{ cron: "0 * * * *", job: "a", nope: 1 } as never],
      }),
    ).toThrow("unknown field");
    expect(() => defineJobs({ jobs: { a: () => {} }, schedules: [42 as never] })).toThrow(
      "schedule must be an object",
    );
  });
});

describe("memory job queue", () => {
  it("processes, retries, and dead-letters jobs", async () => {
    const ctx: Ctx = { done: [] };
    let attempts = 0;
    const jobs = defineJobs<Ctx>({
      jobs: {
        flaky: {
          handler: (c) => {
            attempts += 1;
            if (attempts < 3) {
              throw new Error("not yet");
            }
            c.done.push("flaky");
          },
          maxAttempts: 3,
          retryDelayMs: 1,
        },
        greet: (c, payload: { name: string }) => {
          c.done.push(payload.name);
        },
        hopeless: {
          handler: () => {
            throw new TypeError("always");
          },
          maxAttempts: 2,
          retryDelayMs: 1,
        },
        stringThrow: {
          handler: () => {
            const failure: unknown = "nope";
            throw failure;
          },
          maxAttempts: 1,
        },
      },
    });
    const queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    await queue.drain();
    const { id } = await queue.enqueue("greet", { name: "maya" });
    expect(id).toBeTruthy();
    await queue.enqueue("flaky");
    await queue.enqueue("hopeless", { x: 1 }, { id: "fixed" });
    await queue.enqueue("greet", { name: "later" }, { delayMs: 5 });
    await queue.enqueue("stringThrow");
    await queue.drain();
    expect(ctx.done.toSorted()).toEqual(["flaky", "later", "maya"]);
    expect(queue.pendingCount()).toBe(0);
    expect(queue.deadLetters()).toContainEqual({
      attempts: 2,
      errorName: "TypeError",
      id: "fixed",
      name: "hopeless",
      payload: { x: 1 },
    });
    expect(queue.deadLetters().map((letter) => letter.errorName)).toContain("UnknownError");
    await expect(queue.enqueue("nope")).rejects.toThrow("unknown job");
    await expect(queue.enqueue("greet", null, { delayMs: -1 })).rejects.toThrow("delayMs");
    await expect(queue.enqueue("greet", null, { id: "" })).rejects.toThrow("id must be");
  });

  it("bounds concurrency and pending entries", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs<Ctx>({
      jobs: {
        wait: async (c, payload: { name: string }) => {
          await new Promise((resolve) => {
            setTimeout(resolve, 10);
          });
          c.done.push(payload.name);
        },
      },
    });
    expect(() => createMemoryJobQueue({ concurrency: 0, ctx: () => ctx, jobs })).toThrow(
      "concurrency must be",
    );
    expect(() => createMemoryJobQueue({ ctx: () => ctx, jobs, maxPending: 0 })).toThrow(
      "maxPending must be",
    );
    const queue = createMemoryJobQueue({ concurrency: 1, ctx: () => ctx, jobs, maxPending: 1 });
    await queue.enqueue("wait", { name: "a" });
    await queue.enqueue("wait", { name: "b" });
    await expect(queue.enqueue("wait", { name: "c" })).rejects.toThrow("queue is full");
    await queue.drain();
    expect(ctx.done).toEqual(["a", "b"]);
  });
});

describe("cloudflare queue seam", () => {
  it("produces messages through the binding", async () => {
    const sent: { body: unknown; options: { delaySeconds?: number } | undefined }[] = [];
    const producer = createQueueProducer({
      send: async (body, options) => {
        sent.push({ body, options });
      },
    });
    const { id } = await producer.enqueue("greet", { name: "maya" }, { delayMs: 1500 });
    expect(sent).toEqual([
      { body: { id, name: "greet", payload: { name: "maya" } }, options: { delaySeconds: 2 } },
    ]);
    await producer.enqueue("greet");
    expect(sent[1]?.options).toBeUndefined();
    await expect(producer.enqueue("greet", null, { delayMs: 43_201_000 })).rejects.toThrow(
      "12 hours",
    );
    const binding = { send: async () => {} };
    expect(queueBinding({ JOBS: binding }, "JOBS")).toBe(binding);
    expect(() => queueBinding({}, "JOBS")).toThrow("declare cloudflare.queueBindings");
    expect(() => queueBinding({ JOBS: {} }, "JOBS")).toThrow("declare cloudflare.queueBindings");
  });

  it("acks, retries, and drops poison messages", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs<Ctx>({
      jobs: {
        greet: (c, payload: { name: string }) => {
          c.done.push(payload.name);
        },
        hopeless: {
          handler: () => {
            throw new Error("always");
          },
          maxAttempts: 2,
          retryDelayMs: 1500,
        },
      },
    });
    const events: string[] = [];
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
          message({ id: 42, name: "greet" }, 1),
        ],
        queue: "jobs",
      },
      ctx: () => ctx,
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(ctx.done).toEqual(["maya"]);
    expect(events.toSorted()).toEqual(["ack:1", "ack:1", "ack:1", "ack:1", "ack:2", "retry:2"]);
    expect(errors).toHaveLength(4);
    const messages = errors.map((error) => (error as Error).message).join("\n");
    expect(messages).toContain(
      "queue message does not name a declared job: declared jobs are greet, hopeless",
    );
    expect(messages).not.toContain("garbage");
  });

  it("runs scheduled jobs by cron", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs<Ctx>({
      jobs: {
        hourly: (c, _payload, job) => {
          c.done.push(job.scheduledAt?.toISOString() ?? "none");
        },
      },
      schedules: [{ cron: "0 * * * *", job: "hourly" }],
    });
    await handleScheduled({
      cron: "0 * * * *",
      ctx: () => ctx,
      jobs,
      scheduledAt: new Date("2026-12-15T11:00:00Z"),
    });
    expect(ctx.done).toEqual(["2026-12-15T11:00:00.000Z"]);
    await expect(handleScheduled({ cron: "30 * * * *", ctx: () => ctx, jobs })).rejects.toThrow(
      "no declared schedule",
    );
  });
});

describe("node schedule runner", () => {
  it("reports next runs and stops", () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs<Ctx>({
      jobs: {
        hourly: (c) => {
          c.done.push("ran");
        },
      },
      schedules: [{ cron: "0 * * * *", job: "hourly" }],
    });
    const runner = startJobSchedules({ ctx: () => ctx, jobs });
    const [next] = runner.nextRuns();
    expect(next?.job).toBe("hourly");
    expect(next?.next.getUTCMinutes()).toBe(0);
    runner.stop();
    expect(ctx.done).toEqual([]);
  });

  it("fires due schedules and reports failures", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const ctx: Ctx = { done: [] };
      const failures: string[] = [];
      const jobs = defineJobs<Ctx>({
        jobs: {
          bad: () => {
            throw new Error("boom");
          },
          hourly: (c) => {
            c.done.push("ran");
          },
        },
        schedules: [
          { cron: "* * * * *", job: "hourly" },
          { cron: "* * * * *", job: "bad" },
        ],
      });
      const runner = startJobSchedules({
        ctx: () => ctx,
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
      const jobs = defineJobs<Ctx>({
        jobs: {
          hourly: (c) => {
            c.done.push("ran");
            runner?.stop();
          },
        },
        schedules: [{ cron: "* * * * *", job: "hourly" }],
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
      const jobs = defineJobs<Ctx>({
        jobs: {
          bad: () => {
            throw new Error("boom");
          },
        },
        schedules: [{ cron: "* * * * *", job: "bad" }],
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
    const job = { attempt: 1, id: "j1", name: "send", payload: { to: "a" }, runAt: 0 },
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
      letter: { attempts: 3, errorName: "Error", id: "j1", name: "send", payload: { to: "a" } },
    });
    expect(job.attempt).toBe(1);
  });

  it("selects the first runnable job and bounds pending work", () => {
    const pending = [
      { attempt: 1, id: "a", name: "x", payload: null, runAt: 5000 },
      { attempt: 1, id: "b", name: "x", payload: null, runAt: 1000 },
    ];
    expect(nextRunnableJobIndex(pending, 2000)).toBe(1);
    expect(nextRunnableJobIndex(pending, 500)).toBe(-1);
    expect(jobQueueAccepts(0, 1)).toBe(true);
    expect(jobQueueAccepts(1, 1)).toBe(false);
  });
});
