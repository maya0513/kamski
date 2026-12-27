import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { defineJobs } from "./jobs.ts";
import { jobQueueBindingOf } from "./job-transport.ts";

const tick = { handler: () => {}, payload: v.null() };

const customProducer = () => ({
  deadLetters: null,
  delayPolicy: { maxDelayMs: 0, rounding: "exact" as const },
  drain: null,
  enqueue: async () => ({ effectiveDelayMs: 0, id: "x", kind: "enqueued" as const }),
  enqueueOccurrence: null,
  pendingCount: null,
});

const declareQueue = (queue: unknown) => () =>
  defineJobs({ jobs: { tick }, queue: queue as never });

describe("queue transport declaration", () => {
  it("defaults to a memory queue on node and the JOBS binding on workers", () => {
    const jobs = defineJobs({ jobs: { tick } });
    expect(jobs.queue).toEqual({
      node: {
        concurrency: 1,
        deadLetterRetainMs: 345_600_000,
        maxPending: 10_000,
        transport: "memory",
      },
      workers: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: null,
          maxConcurrency: null,
        },
        transport: "cloudflare",
      },
    });
  });

  it("resolves declared transports, bounds, and consumer settings", () => {
    const jobs = defineJobs({
      jobs: { tick },
      queue: {
        node: {
          concurrency: 4,
          deadLetterRetainMs: 604_800_000,
          maxPending: 50,
          transport: "memory",
        },
        workers: {
          binding: "TASKS",
          consumer: {
            batchSize: 5,
            batchTimeoutMs: 2000,
            deadLetterQueue: "tasks-dead",
            maxConcurrency: 3,
          },
          transport: "cloudflare",
        },
      },
    });
    expect(jobs.queue.node).toEqual({
      concurrency: 4,
      deadLetterRetainMs: 604_800_000,
      maxPending: 50,
      transport: "memory",
    });
    expect(jobs.queue.workers).toEqual({
      binding: "TASKS",
      consumer: {
        batchSize: 5,
        batchTimeoutMs: 2000,
        deadLetterQueue: "tasks-dead",
        maxConcurrency: 3,
      },
      transport: "cloudflare",
    });
    const custom = defineJobs({
      jobs: { tick },
      queue: {
        node: {
          producer: customProducer,
          transport: "custom",
        },
        workers: { deadLetterRetainMs: 60_500, transport: "memory", concurrency: 2 },
      },
    });
    expect(custom.queue.node.transport).toBe("custom");
    expect(custom.queue.workers).toEqual({
      concurrency: 2,
      deadLetterRetainMs: 60_500,
      maxPending: 10_000,
      transport: "memory",
    });
    const boundCustom = defineJobs({
      jobs: { tick },
      queue: {
        workers: {
          binding: "TASKS",
          consumer: { deadLetterQueue: false },
          producer: customProducer,
          transport: "custom",
        },
      },
    });
    expect(boundCustom.queue.workers).toMatchObject({
      binding: "TASKS",
      consumer: { deadLetterQueue: false },
      transport: "custom",
    });
    const unboundCustom = defineJobs({
      jobs: { tick },
      queue: {
        workers: {
          producer: customProducer,
          transport: "custom",
        },
      },
    });
    expect(unboundCustom.queue.workers).toMatchObject({
      binding: null,
      consumer: null,
      transport: "custom",
    });
  });
});

describe("queue transport declaration errors", () => {
  it("rejects invalid transport declarations", () => {
    const declare = declareQueue;
    expect(declare(42)).toThrow("queue must declare the transports");
    expect(declare({ node: { transport: "memory" }, nope: 1 })).toThrow("unknown field");
    expect(declare({ deadLetterRetainMs: 604_800_000 })).toThrow(
      "belongs to the memory transport declaration",
    );
    expect(declare({ deadLetterRetainMs: 604_800_000 })).toThrow(
      "Cloudflare queue retention is a queue-side setting that kamski does not declare",
    );
    expect(declare({ node: { deadLetterRetainMs: "4d", transport: "memory" } })).toThrow(
      "deadLetterRetainMs must be an integer from 60000 to 1209600000",
    );
    expect(declare({ node: { deadLetterRetainMs: 59_999, transport: "memory" } })).toThrow(
      "deadLetterRetainMs must be an integer from 60000 to 1209600000",
    );
    expect(
      declare({ workers: { deadLetterRetainMs: 1_209_600_001, transport: "memory" } }),
    ).toThrow("deadLetterRetainMs must be an integer from 60000 to 1209600000");
    expect(
      declare({
        workers: { binding: "JOBS", deadLetterRetainMs: 604_800_000, transport: "cloudflare" },
      }),
    ).toThrow("unknown field");
    expect(
      declare({
        workers: { deadLetterRetainMs: 604_800_000, producer: customProducer, transport: "custom" },
      }),
    ).toThrow("unknown field");
    expect(declare({ node: 42 })).toThrow("must declare a transport object");
    expect(declare({ node: { transport: "kafka" } })).toThrow('transport must be "memory"');
    expect(declare({ node: { transport: "memory", nope: 1 } })).toThrow("unknown field");
    expect(declare({ node: { concurrency: "2", transport: "memory" } })).toThrow(
      "concurrency must be an integer",
    );
    expect(declare({ node: { concurrency: 0, transport: "memory" } })).toThrow(
      "concurrency must be an integer from 1 to 100",
    );
    expect(declare({ node: { maxPending: 1_000_001, transport: "memory" } })).toThrow(
      "maxPending must be an integer",
    );
    expect(declare({ node: { binding: "JOBS", transport: "cloudflare" } })).toThrow(
      "runs on Workers only",
    );
    expect(declare({ workers: { transport: "cloudflare" } })).toThrow(
      "binding must be a binding name",
    );
    expect(declare({ workers: { binding: "1BAD", transport: "cloudflare" } })).toThrow(
      "must be a binding name",
    );
    expect(declare({ workers: { binding: "ASSETS", transport: "cloudflare" } })).toThrow(
      "reserved names",
    );
    expect(
      declare({ workers: { binding: "JOBS", consumer: 42, transport: "cloudflare" } }),
    ).toThrow("consumer must be an object");
    expect(
      declare({
        workers: { binding: "JOBS", consumer: { nope: 1 }, transport: "cloudflare" },
      }),
    ).toThrow("unknown field");
    expect(
      declare({
        workers: { binding: "JOBS", consumer: { batchSize: 101 }, transport: "cloudflare" },
      }),
    ).toThrow("batchSize must be an integer from 1 to 100");
    expect(
      declare({
        workers: { binding: "JOBS", consumer: { batchTimeoutMs: 1500 }, transport: "cloudflare" },
      }),
    ).toThrow("whole number of seconds");
    expect(
      declare({
        workers: { binding: "JOBS", consumer: { maxConcurrency: 251 }, transport: "cloudflare" },
      }),
    ).toThrow("maxConcurrency must be an integer from 1 to 250");
    expect(
      declare({
        workers: {
          binding: "JOBS",
          consumer: { deadLetterQueue: "Bad_Name" },
          transport: "cloudflare",
        },
      }),
    ).toThrow("deadLetterQueue must be false or a queue name");
    expect(declare({ node: { transport: "custom" } })).toThrow("must declare producer");
    expect(
      declare({ node: { binding: "JOBS", producer: () => tick, transport: "custom" } }),
    ).toThrow("has no queue binding or consumer");
    expect(
      declare({ workers: { consumer: {}, producer: () => tick, transport: "custom" } }),
    ).toThrow("consumer needs a binding");
  });
});

describe("schedule policy declaration", () => {
  it("resolves identity and policies and freezes the payload", () => {
    const shared = { name: "hourly" },
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: () => {},
            payload: v.object({ name: v.string() }),
          },
          tick: { handler: () => {}, maxAttempts: 1, payload: v.null() },
        },
        schedules: [
          {
            catchUp: "latest",
            cron: "0 * * * *",
            id: "hourly-greet",
            job: "greet",
            overlap: "skip",
            payload: shared,
            timeZone: "UTC",
          },
          {
            cron: "*/5 * * * *",
            delivery: "direct",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
          { cron: "30 * * * *", job: "greet", payload: shared, timeZone: "UTC" },
        ],
      });
    expect(jobs.schedules[0]).toEqual({
      catchUp: "latest",
      cron: "0 * * * *",
      delivery: "enqueue",
      id: "hourly-greet",
      job: "greet",
      overlap: "skip",
      payload: { name: "hourly" },
      timeZone: "UTC",
    });
    expect(jobs.schedules[1]).toMatchObject({ delivery: "direct", id: "tick:*/5 * * * *" });
    expect(jobs.schedules[0]?.payload).not.toBe(jobs.schedules[2]?.payload);
    expect(Object.isFrozen(jobs.schedules[0]?.payload)).toBe(true);
    shared.name = "mutated";
    expect(jobs.schedules[0]?.payload).toEqual({ name: "hourly" });
  });

  it("rejects invalid schedule policies and identities", () => {
    const declare =
      (schedule: unknown, job: unknown = tick) =>
      () =>
        defineJobs({
          jobs: { tick: job as never },
          schedules: [schedule as never],
        });
    const base = { cron: "0 * * * *", job: "tick", payload: null, timeZone: "UTC" } as const;
    expect(declare({ ...base, delivery: "later" })).toThrow('delivery must be "enqueue"');
    expect(declare({ ...base, overlap: "queue" })).toThrow('overlap must be "allow"');
    expect(declare({ ...base, catchUp: "all" })).toThrow('catchUp must be "skip"');
    expect(declare({ ...base, id: "1bad" })).toThrow("schedule id");
    expect(declare({ ...base, id: 42 })).toThrow("schedule id");
    expect(declare({ ...base, delivery: "direct" }, { ...tick, maxAttempts: 3 })).toThrow(
      "not retried and waits for the next tick",
    );
    expect(declare({ ...base, delivery: "direct" }, { ...tick, retryDelayMs: 100 })).toThrow(
      "remove retryDelayMs",
    );
    expect(() =>
      defineJobs({
        jobs: { tick },
        schedules: [
          { ...base, id: "hourly" },
          { ...base, cron: "30 * * * *", id: "hourly" },
        ],
      }),
    ).toThrow("twice");
    expect(() =>
      defineJobs({
        jobs: { tick },
        schedules: [base, base],
      }),
    ).toThrow("declare a distinct id");
  });
});

describe("jobQueueBindingOf", () => {
  it("returns the binding and consumer for cloudflare and bound custom transports", () => {
    const cloudflare = defineJobs({
        jobs: { tick },
        queue: {
          workers: { binding: "TASKS", consumer: { batchSize: 5 }, transport: "cloudflare" },
        },
      }),
      boundCustom = defineJobs({
        jobs: { tick },
        queue: {
          workers: {
            binding: "TASKS",
            consumer: { batchSize: 5, deadLetterQueue: false },
            producer: customProducer,
            transport: "custom",
          },
        },
      }),
      boundCustomEnabled = defineJobs({
        jobs: { tick },
        queue: {
          workers: {
            binding: "TASKS",
            consumer: { batchSize: 5 },
            producer: customProducer,
            transport: "custom",
          },
        },
      }),
      unboundCustom = defineJobs({
        jobs: { tick },
        queue: { workers: { producer: customProducer, transport: "custom" } },
      }),
      memory = defineJobs({
        jobs: { tick },
        queue: { workers: { transport: "memory" } },
      });
    expect(jobQueueBindingOf(cloudflare.queue)).toEqual({
      binding: "TASKS",
      consumer: { batchSize: 5, batchTimeoutMs: null, deadLetterQueue: null, maxConcurrency: null },
      deadLetterBinding: "TASKS_DLQ",
    });
    expect(jobQueueBindingOf(boundCustom.queue)).toMatchObject({
      binding: "TASKS",
      deadLetterBinding: null,
    });
    expect(jobQueueBindingOf(boundCustomEnabled.queue)).toMatchObject({
      binding: "TASKS",
      deadLetterBinding: "TASKS_DLQ",
    });
    expect(jobQueueBindingOf(unboundCustom.queue)).toBeNull();
    expect(jobQueueBindingOf(memory.queue)).toBeNull();
  });
});
