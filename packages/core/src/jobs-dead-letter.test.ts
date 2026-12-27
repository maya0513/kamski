import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import { createJobsHarness } from "./jobs-harness.ts";
import { createMemoryJobQueue, defineJobs } from "./jobs.ts";
import { handleQueueBatch, type QueueMessageLike } from "./jobs-cloudflare.ts";

function failingJobs(queue?: Parameters<typeof defineJobs>[0]["queue"]) {
  return defineJobs({
    jobs: {
      hopeless: {
        handler: () => {
          throw new Error("always");
        },
        maxAttempts: 1,
        payload: v.null(),
      },
    },
    ...(queue === undefined ? {} : { queue }),
  });
}

const customProducer = () => ({
  deadLetters: null,
  delayPolicy: { maxDelayMs: 0, rounding: "exact" as const },
  drain: null,
  enqueue: async () => ({ effectiveDelayMs: 0, id: "x", kind: "enqueued" as const }),
  enqueueOccurrence: null,
  pendingCount: null,
});

function message(body: unknown, events: string[], attempts = 1): QueueMessageLike {
  return {
    ack: () => events.push("ack"),
    attempts,
    body,
    retry: () => events.push("retry"),
  };
}

describe("dead letter retention in the memory queue", () => {
  it("keeps the body until the declared retention expires, then releases it without a read", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
      const jobs = failingJobs({ node: { deadLetterRetainMs: 60_000, transport: "memory" } }),
        queue = createMemoryJobQueue({ ctx: () => null, jobs });
      await queue.enqueue("hopeless", null, { id: "one" });
      await queue.drain();
      expect(queue.deadLetters()).toEqual([
        {
          attempts: 1,
          deadAt: "2026-12-21T00:00:00.000Z",
          errorName: "Error",
          id: "one",
          idempotencyKey: null,
          name: "hopeless",
          payload: null,
          scheduleId: null,
          scheduledAt: null,
        },
      ]);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(queue.deadLetters()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(queue.deadLetters()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("prunes expired letters when a later letter arrives and when they are read", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
      const jobs = failingJobs({ node: { deadLetterRetainMs: 60_000, transport: "memory" } }),
        queue = createMemoryJobQueue({ ctx: () => null, jobs });
      await queue.enqueue("hopeless", null, { id: "old" });
      await queue.drain();
      vi.setSystemTime(new Date("2026-12-21T00:01:00Z"));
      await queue.enqueue("hopeless", null, { id: "new" });
      await queue.drain();
      expect(queue.deadLetters().map((letter) => letter.id)).toEqual(["new"]);
      vi.setSystemTime(new Date("2026-12-21T00:02:00Z"));
      expect(queue.deadLetters()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("dead letter retention source", () => {
  it("uses the workers memory declaration when node is custom, and the default when neither is memory", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
      const workersMemory = failingJobs({
          node: { producer: customProducer, transport: "custom" },
          workers: { deadLetterRetainMs: 60_000, transport: "memory" },
        }),
        workersQueue = createMemoryJobQueue({ ctx: () => null, jobs: workersMemory }),
        neitherMemory = failingJobs({
          node: { producer: customProducer, transport: "custom" },
          workers: { binding: "JOBS", transport: "cloudflare" },
        }),
        defaultQueue = createMemoryJobQueue({ ctx: () => null, jobs: neitherMemory });
      await workersQueue.enqueue("hopeless", null, { id: "workers" });
      await defaultQueue.enqueue("hopeless", null, { id: "default" });
      await workersQueue.drain();
      await defaultQueue.drain();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(workersQueue.deadLetters()).toEqual([]);
      expect(defaultQueue.deadLetters().map((letter) => letter.id)).toEqual(["default"]);
      expect(() =>
        createMemoryJobQueue({ ctx: () => null, deadLetterRetainMs: 59_999, jobs: neitherMemory }),
      ).toThrow("deadLetterRetainMs must be an integer from 60000 to 1209600000");
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors the declared dead letter retention in the harness memory queue", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
      const jobs = failingJobs({
          node: { deadLetterRetainMs: 60_000, transport: "memory" },
        }),
        harness = createJobsHarness({ ctx: {}, jobs });
      await harness.queue.enqueue("hopeless", null, { id: "harness" });
      await harness.drain();
      expect(harness.deadLetters().map((letter) => letter.id)).toEqual(["harness"]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.deadLetters()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors the declared dead letter retention in the declared harness queue", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
      const jobs = failingJobs({
          node: { deadLetterRetainMs: 60_000, transport: "memory" },
        }),
        harness = createJobsHarness({ ctx: {}, jobs, queue: "declared" });
      await harness.queue.enqueue("hopeless", null, { id: "declared" });
      await harness.drain();
      expect(harness.deadLetters().map((letter) => letter.id)).toEqual(["declared"]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.deadLetters()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("dead letter preservation on Cloudflare", () => {
  it("retries instead of acking when the dead letter binding is absent or malformed", async () => {
    const jobs = failingJobs(),
      events: string[] = [],
      errors: unknown[] = [];
    await handleQueueBatch({
      batch: { messages: [message({ name: "hopeless", payload: null }, events)], queue: "jobs" },
      ctx: () => null,
      jobs,
      onError: (error) => errors.push(error),
    });
    await handleQueueBatch({
      batch: { messages: [message("garbage", events)], queue: "jobs" },
      ctx: () => null,
      deadLetter: {} as never,
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(events).toEqual(["retry", "retry"]);
    expect(errors).toHaveLength(2);
  });

  it("acks without a dead letter body when deadLetterQueue is false", async () => {
    const jobs = failingJobs({
        workers: {
          binding: "JOBS",
          consumer: { deadLetterQueue: false },
          transport: "cloudflare",
        },
      }),
      events: string[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          message({ name: "hopeless", payload: null }, events),
          message("garbage", events),
        ],
        queue: "jobs",
      },
      ctx: () => null,
      jobs,
    });
    expect(events).toEqual(["ack", "ack"]);
  });

  it("retries when sending the dead letter body fails, then preserves it on redelivery", async () => {
    const jobs = failingJobs(),
      events: string[] = [],
      errors: unknown[] = [],
      dead: unknown[] = [];
    let failSend = true;
    const deliver = async (): Promise<void> => {
      await handleQueueBatch({
        batch: {
          messages: [message({ id: "one", name: "hopeless", payload: null }, events)],
          queue: "jobs",
        },
        ctx: () => null,
        deadLetter: {
          send: async (body) => {
            if (failSend) {
              throw new Error("dead letter queue unavailable");
            }
            dead.push(body);
          },
        },
        jobs,
        onError: (error) => errors.push(error),
      });
    };
    await deliver();
    expect(events).toEqual(["retry"]);
    expect(dead).toEqual([]);
    expect(errors.map((error) => (error as Error).message)).toEqual([
      "always",
      "dead letter queue unavailable",
    ]);
    failSend = false;
    await deliver();
    expect(events).toEqual(["retry", "ack"]);
    expect(dead).toEqual([{ id: "one", name: "hopeless", payload: null }]);
  });

  it("does not run the handler again beyond maxAttempts and preserves the body", async () => {
    let calls = 0;
    const jobs = defineJobs({
        jobs: {
          tick: {
            handler: () => {
              calls += 1;
            },
            maxAttempts: 2,
            payload: v.null(),
          },
        },
      }),
      events: string[] = [],
      errors: unknown[] = [],
      dead: unknown[] = [];
    await handleQueueBatch({
      batch: { messages: [message({ name: "tick", payload: null }, events, 3)], queue: "jobs" },
      ctx: () => null,
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error) => errors.push(error),
    });
    expect(calls).toBe(0);
    expect(events).toEqual(["ack"]);
    expect(dead).toEqual([{ name: "tick", payload: null }]);
    expect((errors[0] as Error).message).toContain("beyond the declared maxAttempts 2");
  });
});
