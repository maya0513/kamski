import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { attachJobQueue, createJobQueueRuntime } from "./job-runtime.ts";
import { defineJobs } from "./jobs.ts";

const tickJobs = () => defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });

describe("job queue runtime edges", () => {
  it("rejects an unknown runtime name", () => {
    expect(() =>
      createJobQueueRuntime({
        ctx: () => null,
        env: undefined,
        jobs: tickJobs(),
        runtime: "edge" as "node",
      }),
    ).toThrow('createJobQueueRuntime runtime must be "node" or "workers"');
  });

  it("rejects a non-object ctx and a ctx that already declares jobQueue", () => {
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: (ctx: { done: string[] }) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
    });
    expect(() =>
      attachJobQueue({ ctx: null as never, env: undefined, jobs, runtime: "node" }),
    ).toThrow("attachJobQueue ctx must be an object");
    expect(() =>
      attachJobQueue({
        ctx: { done: [], jobQueue: null } as { done: string[] },
        env: undefined,
        jobs,
        runtime: "node",
      }),
    ).toThrow("ctx already declares jobQueue");
  });

  it("uses ctxForJobs for handler ctx when declared", async () => {
    const done: string[] = [];
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: (ctx: { done: string[] }) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
    });
    const attached = attachJobQueue({
      ctx: { done: [] as string[] },
      ctxForJobs: () => ({ done }),
      env: undefined,
      jobs,
      runtime: "node",
    });
    await attached.runtime?.queue.enqueue("tick", null);
    await attached.runtime?.drain?.();
    expect(done).toEqual(["ran"]);
  });
});

describe("attach without ctxForJobs", () => {
  it("runs handlers with the attached ctx", async () => {
    const done: string[] = [];
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: (ctx: { done: string[] }) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
    });
    const attached = attachJobQueue({
      ctx: { done },
      env: undefined,
      jobs,
      runtime: "node",
    });
    await attached.runtime?.queue.enqueue("tick", null);
    await attached.runtime?.drain?.();
    expect(done).toEqual(["ran"]);
  });
});

describe("delay rounding", () => {
  it("keeps exact delays and rounds cloudflare delays up", async () => {
    const { effectiveDelayMs } = await import("./job-queue.ts");
    expect(effectiveDelayMs(1500, { maxDelayMs: 0, rounding: "exact" })).toBe(1500);
    expect(effectiveDelayMs(1500, { maxDelayMs: 0, rounding: "ceil-to-seconds" })).toBe(2000);
  });
});
