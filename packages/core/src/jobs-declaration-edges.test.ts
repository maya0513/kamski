import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { assertJobsDeclaration, createMemoryJobQueue, defineJobs } from "./jobs.ts";
import { handleScheduled } from "./jobs-cloudflare.ts";

describe("defineJobs edges", () => {
  it("rejects a non-function onError and a non-array schedules declaration", () => {
    const tick = { handler: () => {}, payload: v.null() };
    expect(() => defineJobs({ jobs: { tick }, onError: "nope" as never })).toThrow(
      "defineJobs onError must be a function",
    );
    expect(() => defineJobs({ jobs: { tick }, schedules: {} as never })).toThrow(
      "defineJobs schedules must be an array",
    );
  });

  it("rejects preparing a payload for an unknown job", () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });
    expect(() => jobs.preparePayload("nope", null)).toThrow('unknown job "nope"');
  });

  it("reports final failures through the declared onError", async () => {
    const errors: string[] = [];
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: () => {
            const failure: unknown = "handler string failure";
            throw failure;
          },
          maxAttempts: 1,
          payload: v.null(),
        },
      },
      onError: (error) => {
        errors.push(String(error));
        throw new Error("reporter failed");
      },
    });
    const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs });
    await queue.enqueue("tick", null);
    await queue.drain();
    expect(errors).toEqual(["handler string failure"]);
    expect(queue.deadLetters()[0]?.errorName).toBe("UnknownError");
  });

  it("recognizes a foreign jobs declaration by shape", () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });
    const foreign = { ...jobs };
    expect(assertJobsDeclaration(foreign)).toBe(foreign);
  });

  it("rejects malformed memory queue options", () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });
    expect(() => createMemoryJobQueue(null as never)).toThrow(
      "createMemoryJobQueue options must be an object",
    );
    expect(() => createMemoryJobQueue({ ctx: null as never, jobs })).toThrow(
      "createMemoryJobQueue ctx must be a function",
    );
  });
});

describe("scheduled firing edges", () => {
  it("accepts a ctx value for handleScheduled and reports exact delays", async () => {
    const done: string[] = [];
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: () => {
            done.push("ran");
          },
          payload: v.null(),
        },
      },
      schedules: [
        {
          cron: "0 * * * *",
          delivery: "direct",
          id: "hourly",
          job: "tick",
          payload: null,
          timeZone: "UTC",
        },
      ],
    });
    await handleScheduled({
      cron: "0 * * * *",
      ctx: { done },
      jobs,
      scheduledAt: new Date("2026-12-15T11:00:00Z"),
    });
    expect(done).toEqual(["ran"]);
    const queue = createMemoryJobQueue({ ctx: () => ({ done }), jobs });
    await expect(queue.enqueue("tick", null, { delayMs: 1500 })).resolves.toMatchObject({
      effectiveDelayMs: 1500,
      kind: "enqueued",
    });
  });
});

describe("foreign declaration shape", () => {
  it("accepts a declaration-shaped object with schedules and no dedupe store", () => {
    const jobs = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", job: "tick", payload: null, timeZone: "UTC" }],
    });
    const foreign: Record<string, unknown> = { ...jobs };
    delete foreign.dedupeStore;
    expect(assertJobsDeclaration(foreign)).toBe(foreign);
    const withStore: Record<string, unknown> = { ...jobs, dedupeStore: {} };
    expect(assertJobsDeclaration(withStore)).toBe(withStore);
  });
});
