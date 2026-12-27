import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createJobsHarness } from "./jobs-harness.ts";
import { defineJobs, type JobProducer, type JobQueueCtx, type JobsOptions } from "./jobs.ts";

interface Ctx {
  done: string[];
}

function scheduledTickJobs(queue: NonNullable<JobsOptions<Ctx, { tick: null }>["queue"]>) {
  return defineJobs({
    jobs: { tick: { handler: () => {}, payload: v.null() } },
    queue,
    schedules: [{ cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" }],
  });
}

describe("jobs harness queue choice", () => {
  it("requires an explicit queue choice when the declared node transport is not memory", () => {
    const jobs = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      queue: {
        node: {
          producer: () => {
            throw new Error("producer must not be created");
          },
          transport: "custom",
        },
      },
    });
    expect(() => createJobsHarness({ ctx: { done: [] }, jobs })).toThrow(
      'pass queue: "memory" to run handlers through an isolated memory queue instead of the declared producer, or queue: "declared" to run the declared producer with its side effects',
    );
    expect(() =>
      createJobsHarness({ ctx: { done: [] }, jobs, runtime: "workers" } as never),
    ).toThrow('declare it with queue: "declared" instead');
  });

  it("rejects conflicting and malformed queue choice fields", () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } }),
      base = { ctx: { done: [] }, jobs },
      cases: [unknown, string][] = [
        [null, "options must be an object"],
        [{ ...base, nope: 1 }, 'unknown field "nope"'],
        [{ ...base, queue: "kafka" }, 'queue must be "memory"'],
        [
          { ...base, concurrency: 2, queue: "declared" },
          'concurrency conflicts with queue: "declared"',
        ],
        [
          { ...base, maxPending: 2, queue: "declared" },
          'maxPending conflicts with queue: "declared"',
        ],
        [{ ...base, queue: "declared", runtime: "deno" }, 'runtime must be "node" or "workers"'],
        [{ ...base, env: {}, queue: "memory" }, "env conflicts with the memory queue choice"],
        [
          { ...base, queue: "memory", runtime: "node" },
          "runtime conflicts with the memory queue choice",
        ],
      ];
    for (const [options, message] of cases) {
      expect(() => createJobsHarness(options as never), message).toThrow(message);
    }
  });
});

describe("jobs harness declared queue", () => {
  it("runs the declared send-only producer and throws for its null hooks", async () => {
    const calls: unknown[] = [];
    let producerCtx: Promise<unknown> = Promise.resolve(null);
    const jobs = scheduledTickJobs({
        node: {
          producer: (args) => {
            producerCtx = args.ctx();
            const producer: JobProducer<{ tick: null }> = {
              deadLetters: null,
              delayPolicy: { maxDelayMs: 0, rounding: "exact" },
              drain: null,
              enqueue: async (name, payload, options) => {
                calls.push({ name, options, payload });
                return { effectiveDelayMs: 0, id: options?.id ?? "sent", kind: "enqueued" };
              },
              enqueueOccurrence: null,
              pendingCount: null,
            };
            return producer;
          },
          transport: "custom",
        },
      }),
      harness = createJobsHarness({ ctx: { done: [] }, jobs, queue: "declared" });
    expect(((await producerCtx) as { jobQueue: unknown }).jobQueue).toBe(harness.queue);
    expect(harness.drain.bind(harness)).toThrow("harness drain() is unavailable");
    expect(harness.drain.bind(harness)).toThrow("declares drain: null");
    expect(() => harness.deadLetters()).toThrow("harness deadLetters() is unavailable");
    expect(() => harness.pendingCount()).toThrow("harness pendingCount() is unavailable");
    const fired = await harness.fireSchedule("hourly", new Date("2026-12-15T11:00:00Z")),
      cron = await harness.fireCron("0 * * * *", new Date("2026-12-15T12:00:00Z"));
    expect(fired.kind).toBe("enqueued");
    expect(cron.map((result) => result.kind)).toEqual(["enqueued"]);
    expect(calls).toEqual(
      ["hourly@2026-12-15T11:00:00.000Z", "hourly@2026-12-15T12:00:00.000Z"].map((id) => ({
        name: "tick",
        options: { id },
        payload: null,
      })),
    );
  });

  it("sends declared workers occurrences to the env queue binding", async () => {
    const sent: unknown[] = [],
      jobs = scheduledTickJobs({ workers: { binding: "TASKS", transport: "cloudflare" } }),
      harness = createJobsHarness({
        ctx: { done: [] },
        env: {
          TASKS: {
            send: async (body: unknown) => {
              sent.push(body);
            },
          },
        },
        jobs,
        queue: "declared",
        runtime: "workers",
      });
    const fired = await harness.fireSchedule("hourly", new Date("2026-12-15T11:00:00Z"));
    expect(fired.kind).toBe("enqueued");
    expect(sent).toEqual([
      {
        id: "hourly@2026-12-15T11:00:00.000Z",
        name: "tick",
        occurrence: { scheduleId: "hourly", scheduledTime: Date.parse("2026-12-15T11:00:00Z") },
        payload: null,
      },
    ]);
    expect(harness.drain.bind(harness)).toThrow("declares drain: null");
  });

  it("runs the declared memory producer with handler follow-up enqueues", async () => {
    const jobs = defineJobs({
        jobs: {
          again: {
            handler: (ctx: Ctx) => {
              ctx.done.push("again");
            },
            payload: v.null(),
          },
          first: {
            handler: async (ctx: JobQueueCtx<Ctx, { again: null; first: null }>) => {
              ctx.done.push("first");
              await ctx.jobQueue.enqueue("again", null);
            },
            payload: v.null(),
          },
        },
        queue: { node: { concurrency: 1, maxPending: 10, transport: "memory" } },
      }),
      harness = createJobsHarness({
        createCtx: (): Ctx => ({ done: [] }),
        jobs,
        queue: "declared",
      });
    await harness.queue.enqueue("first", null);
    await harness.drain();
    expect(harness.ctx.done).toEqual(["first", "again"]);
    expect(harness.pendingCount()).toBe(0);
    expect(harness.deadLetters()).toEqual([]);
  });
});
