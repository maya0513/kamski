import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { attachJobQueue, createJobQueueRuntime } from "./job-runtime.ts";
import { createJobsHarness } from "./jobs-harness.ts";
import { createMemoryJobDedupeStore, defineJobs, type JobProducer } from "./jobs.ts";

interface Ctx {
  done: string[];
}

describe("jobs harness", () => {
  it("fills ctx.jobQueue and fires occurrences through the memory queue", async () => {
    const jobs = defineJobs({
        jobs: {
          greet: {
            handler: (ctx: Ctx, payload, job) => {
              ctx.done.push(`${payload.name}:${job.scheduleId}`);
            },
            payload: v.object({ name: v.string() }),
          },
          hopeless: {
            handler: () => {
              throw new TypeError("always");
            },
            maxAttempts: 2,
            payload: v.null(),
            retryDelayMs: 1,
          },
        },
        queue: { node: { concurrency: 2, maxPending: 5, transport: "memory" } },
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
      harness = createJobsHarness({ createCtx: (): Ctx => ({ done: [] }), jobs });
    expect(harness.ctx.jobQueue).toBe(harness.queue);
    expect(Object.keys(harness.queue).toSorted()).toEqual(["delayPolicy", "enqueue"]);
    const fired = await harness.fireSchedule("hourly", new Date("2026-12-15T11:00:00Z"));
    expect(fired.kind).toBe("enqueued");
    await harness.queue.enqueue("greet", { name: "manual" });
    await harness.queue.enqueue("hopeless", null, { id: "fixed" });
    await harness.drain();
    expect(harness.ctx.done.toSorted()).toEqual(["hourly:hourly", "manual:null"]);
    expect(harness.pendingCount()).toBe(0);
    expect(harness.deadLetters()).toEqual([
      {
        attempts: 2,
        deadAt: expect.any(String),
        errorName: "TypeError",
        id: "fixed",
        idempotencyKey: null,
        name: "hopeless",
        payload: null,
        scheduleId: null,
        scheduledAt: null,
      },
    ]);
    const duplicate = await harness.fireCron("0 * * * *", new Date("2026-12-15T11:00:00Z"));
    expect(duplicate.map((result) => result.kind)).toEqual(["duplicate"]);
    await expect(harness.fireSchedule("nope")).rejects.toThrow("unknown schedule id");
    await expect(harness.fireCron("30 * * * *")).rejects.toThrow("no declared schedule");
  });

  it("runs an isolated memory queue instead of the declared custom producer", async () => {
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
        queue: {
          node: {
            producer: () => {
              throw new Error("custom producer is not used by the harness");
            },
            transport: "custom",
          },
        },
        schedules: [
          {
            cron: "0 9 * * 1",
            delivery: "direct",
            id: "monday",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
        ],
      }),
      harness = createJobsHarness({ concurrency: 1, ctx, jobs, maxPending: 1, queue: "memory" });
    const fired = await harness.fireCron("0 9 * * 2", new Date("2026-12-14T09:00:00Z"));
    expect(fired.map((result) => result.kind)).toEqual(["ran"]);
    expect(ctx.done).toEqual(["ran"]);
  });

  it("isolates the declared dedupe store between harnesses", async () => {
    const jobs = defineJobs({
      dedupeStore: createMemoryJobDedupeStore(),
      jobs: {
        send: {
          handler: (ctx: Ctx) => {
            ctx.done.push("sent");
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
      queue: { node: { concurrency: 1, maxPending: 5, transport: "memory" } },
    });
    const runHarness = async (): Promise<string[]> => {
      const harness = createJobsHarness({ createCtx: (): Ctx => ({ done: [] }), jobs });
      await harness.queue.enqueue("send", null, { idempotencyKey: "notice-1" });
      await harness.drain();
      return harness.ctx.done;
    };
    expect(await runHarness()).toEqual(["sent"]);
    expect(await runHarness()).toEqual(["sent"]);
  });

  it("rejects a ctx that already declares jobQueue", async () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });
    expect(() => createJobsHarness({ ctx: { done: [], jobQueue: {} }, jobs })).toThrow(
      "already declares jobQueue",
    );
    expect(() => createJobsHarness({ ctx: null, jobs })).toThrow(
      "createCtx must return an object ctx",
    );
    await Promise.resolve();
  });
});

describe("framework job queue runtime", () => {
  it("creates memory, cloudflare, and custom producers from the declaration", async () => {
    const ctx: Ctx = { done: [] },
      sent: unknown[] = [],
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            payload: v.null(),
          },
        },
        queue: {
          node: { concurrency: 1, maxPending: 2, transport: "memory" },
          workers: { binding: "TASKS", transport: "cloudflare" },
        },
      }),
      memory = createJobQueueRuntime({
        ctx: async () => ctx,
        env: undefined,
        jobs,
        runtime: "node",
      });
    await memory.queue.enqueue("tick", null);
    await memory.drain?.();
    expect(ctx.done).toEqual(["ran"]);
    expect(memory.deadLetters?.()).toEqual([]);
    expect(memory.pendingCount?.()).toBe(0);
    const cloudflare = createJobQueueRuntime({
      ctx: async () => ctx,
      env: {
        TASKS: {
          send: async (body: unknown) => {
            sent.push(body);
          },
        },
      },
      jobs,
      runtime: "workers",
    });
    await cloudflare.queue.enqueue("tick", null, { id: "one" });
    expect(sent).toEqual([{ id: "one", name: "tick", payload: null }]);
    expect(cloudflare.drain).toBeNull();
    expect(cloudflare.deadLetters).toBeNull();
    expect(cloudflare.pendingCount).toBeNull();
    expect(() =>
      createJobQueueRuntime({ ctx: async () => ctx, env: {}, jobs, runtime: "workers" }),
    ).toThrow("the TASKS queue binding is missing");
  });

  it("passes env, binding, ctx, and jobs to a custom producer", async () => {
    const seen: unknown[] = [],
      jobs = defineJobs({
        jobs: { tick: { handler: () => {}, payload: v.null() } },
        queue: {
          workers: {
            binding: "TASKS",
            producer: (args) => {
              args.ctx().catch(() => {});
              seen.push({
                binding: args.binding !== null,
                env: args.env,
                jobs: args.jobs.names,
              });
              const queue: JobProducer<{ tick: null }> = {
                deadLetters: null,
                delayPolicy: { maxDelayMs: 0, rounding: "exact" },
                drain: null,
                enqueue: async () => ({ effectiveDelayMs: 0, id: "x", kind: "enqueued" }),
                enqueueOccurrence: null,
                pendingCount: null,
              };
              return queue;
            },
            transport: "custom",
          },
        },
      }),
      runtime = createJobQueueRuntime({
        ctx: async () => ({ done: [] }),
        env: { TASKS: { send: async () => {} }, marker: "env" },
        jobs,
        runtime: "workers",
      });
    expect(seen).toEqual([
      { binding: true, env: { TASKS: expect.anything(), marker: "env" }, jobs: ["tick"] },
    ]);
    expect(runtime.drain).toBeNull();
    expect(runtime.deadLetters).toBeNull();
    expect(runtime.pendingCount).toBeNull();
    const bad = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      queue: {
        node: { producer: () => ({}) as never, transport: "custom" },
      },
    });
    expect(() =>
      createJobQueueRuntime({
        ctx: async () => ({ done: [] }),
        env: undefined,
        jobs: bad,
        runtime: "node",
      }),
    ).toThrow('producer return value is missing the "deadLetters" field');
  });

  it("attaches the queue to ctx and leaves jobless ctx untouched", () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } }),
      ctx: Ctx = { done: [] },
      attached = attachJobQueue({
        ctx,
        ctxForJobs: async () => ctx,
        env: undefined,
        jobs,
        runtime: "node",
      });
    expect(attached.runtime).not.toBeNull();
    attached.runtime?.queue.enqueue("tick", null).catch(() => {});
    attached.runtime?.drain?.().catch(() => {});
    expect((ctx as Ctx & { jobQueue?: unknown }).jobQueue).toBe(attached.runtime?.queue);
    const bare: Ctx = { done: [] },
      untouched = attachJobQueue({
        ctx: bare,
        ctxForJobs: async () => bare,
        env: undefined,
        jobs: null,
        runtime: "node",
      });
    expect(untouched).toEqual({ ctx: bare, runtime: null });
  });
});
