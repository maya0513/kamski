import { describe, expect, it, vi } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createMemoryJobQueue, defineJobs } from "./jobs.ts";

describe("job queue model correspondence", () => {
  it("drives the model actions the implementation performs", async () => {
    vi.resetModules();
    const model = await import("./jobs.tla.ts");
    const invariants = [
      model.noJobIsLost,
      model.pendingBounded,
      model.attemptsBounded,
      model.deadLettersExhaustedAttempts,
      model.pendingIdempotencyKeysUnique,
    ];
    const step = (action: () => void): void => {
      action();
      for (const invariant of invariants) {
        expect(invariant()).toBe(true);
      }
    };
    step(() => {
      model.enqueue("a");
    });
    step(() => {
      model.enqueue("a");
    });
    step(() => {
      model.enqueue("b");
    });
    step(() => {
      model.run("fail");
    });
    step(() => {
      model.run("fail");
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.run("fail");
    });
    step(() => {
      model.run("succeed");
    });
    step(() => {
      model.enqueue("a");
    });
    step(() => {
      model.run("succeed");
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.run("fail");
    });
    expect(model.eventuallyDrained()).toBe(true);
  });

  it("advances time while a job is runnable and another is waiting to retry", async () => {
    vi.resetModules();
    const model = await import("./jobs.tla.ts");
    model.enqueue("a");
    model.enqueue("none");
    model.run("fail");
    model.tick();
    expect(model.noJobIsLost()).toBe(true);
    model.run("succeed");
    model.run("fail");
    model.tick();
    model.tick();
    model.run("succeed");
    expect(model.eventuallyDrained()).toBe(true);
    expect(model.noJobIsLost()).toBe(true);
  });

  it("matches dead letters and the pending bound in the queue", async () => {
    const jobs = defineJobs({
      jobs: {
        fail: {
          handler: (ctx: { attempts: number[] }, _payload, job) => {
            ctx.attempts.push(job.attempt);
            throw new Error("boom");
          },
          maxAttempts: 3,
          payload: v.null(),
          retryDelayMs: 1,
        },
      },
    });
    const attempts: number[] = [];
    const queue = createMemoryJobQueue({
      ctx: () => ({ attempts }),
      jobs,
      maxPending: 2,
    });
    await queue.enqueue("fail", null);
    await queue.drain();
    expect(attempts).toEqual([1, 2, 3]);
    expect(queue.deadLetters()).toHaveLength(1);
    expect(queue.deadLetters()[0]?.attempts).toBe(3);
    expect(queue.pendingCount()).toBe(0);
  });
});
