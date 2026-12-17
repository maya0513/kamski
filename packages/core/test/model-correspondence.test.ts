import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryJobQueue, defineJobs } from "../src/jobs.ts";

describe("job queue model correspondence", () => {
  it("drives the model actions the implementation performs", async () => {
    vi.resetModules();
    const model = await import("../../../models/jobs.tla.ts");
    const invariants = [
      model.noJobIsLost,
      model.pendingBounded,
      model.attemptsBounded,
      model.deadLettersExhaustedAttempts,
      model.pendingIdsUnique,
    ];
    const step = (action: () => void): void => {
      action();
      for (const invariant of invariants) {
        expect(invariant()).toBe(true);
      }
    };
    step(() => {
      model.enqueue();
    });
    step(() => {
      model.enqueue();
    });
    step(() => {
      model.enqueue();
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
      model.enqueue();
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

  it("matches dead letters and the pending bound in the queue", async () => {
    const jobs = defineJobs<{ attempts: number[] }>({
      jobs: {
        fail: {
          handler: (ctx, _payload, job) => {
            ctx.attempts.push(job.attempt);
            throw new Error("boom");
          },
          maxAttempts: 3,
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
    await queue.enqueue("fail");
    await queue.drain();
    expect(attempts).toEqual([1, 2, 3]);
    expect(queue.deadLetters()).toHaveLength(1);
    expect(queue.deadLetters()[0]?.attempts).toBe(3);
    expect(queue.pendingCount()).toBe(0);
  });
});
