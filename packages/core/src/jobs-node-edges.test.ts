import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import { defineJobs } from "./jobs.ts";
import { startJobSchedules } from "./jobs-node.ts";

interface Ctx {
  done: string[];
  jobQueue?: unknown;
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

describe("node schedule runner edges", () => {
  it("does not catch up after an immediate stop", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T11:30:00Z"));
      const ctx: Ctx = { done: [] };
      const jobs = defineJobs({
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            maxAttempts: 1,
            payload: v.null(),
          },
        },
        schedules: [
          {
            catchUp: "latest",
            cron: "0 * * * *",
            delivery: "direct",
            id: "hourly",
            job: "tick",
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
      const runner = startJobSchedules({ ctx: () => ctx, jobs });
      runner.stop();
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.done).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("contains a throwing onError and does not re-arm after stop during a run", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T11:59:30Z"));
      const ctx: Ctx = { done: [] };
      const gate = deferred();
      let mode = "fail";
      const jobs = defineJobs({
        jobs: {
          tick: {
            handler: async (c: Ctx) => {
              if (mode === "fail") {
                throw new Error("scheduled failure");
              }
              await gate.promise;
              c.done.push("ran");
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
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
      const runner = startJobSchedules({
        ctx: () => ctx,
        jobs,
        onError: () => {
          throw new Error("reporter failed");
        },
      });
      await vi.advanceTimersByTimeAsync(30_000);
      mode = "wait";
      await vi.advanceTimersByTimeAsync(60_000);
      runner.stop();
      gate.resolve();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(180_000);
      expect(ctx.done).toEqual(["ran"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("node schedule ctx value", () => {
  it("accepts a ctx value instead of a factory", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T11:59:30Z"));
      const ctx: Ctx = { done: [] };
      const jobs = defineJobs({
        jobs: {
          tick: {
            handler: (c: Ctx) => {
              c.done.push("ran");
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
            payload: null,
            timeZone: "UTC",
          },
        ],
      });
      const runner = startJobSchedules({ ctx, jobs });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(ctx.done).toEqual(["ran"]);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
