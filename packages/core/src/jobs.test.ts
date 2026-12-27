import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { assertJobsDeclaration, createMemoryJobQueue, defineJobs } from "./jobs.ts";
import { handleScheduled } from "./jobs-cloudflare.ts";
interface Ctx {
  done: string[];
}

describe("defineJobs", () => {
  it("declares jobs and schedules and runs handlers with validated payloads", async () => {
    const jobs = defineJobs({
      jobs: {
        greet: {
          handler: (ctx: Ctx, payload, job) => {
            ctx.done.push(`${payload.name}:${job.attempt}:${job.id}`);
          },
          payload: v.object({ name: v.string() }),
        },
        slow: { handler: async () => {}, maxAttempts: 5, payload: v.null(), retryDelayMs: 50 },
      },
      schedules: [
        { cron: "0 * * * *", job: "greet", payload: { name: "hourly" }, timeZone: "UTC" },
      ],
    });
    expect(jobs.names).toEqual(["greet", "slow"]);
    expect(jobs.has("greet")).toBe(true);
    expect(jobs.has("nope")).toBe(false);
    expect(jobs.maxAttempts("greet")).toBe(3);
    expect(jobs.maxAttempts("slow")).toBe(5);
    expect(jobs.retryDelayMs("slow")).toBe(50);
    expect(jobs.schedules).toEqual([
      {
        catchUp: "skip",
        cron: "0 * * * *",
        delivery: "enqueue",
        id: "greet:0 * * * *",
        job: "greet",
        overlap: "allow",
        payload: { name: "hourly" },
        timeZone: "UTC",
      },
    ]);
    const ctx: Ctx = { done: [] };
    await jobs.run(ctx, "greet", { name: "maya" }, { id: "job-1" });
    await jobs.run(ctx, "slow", null);
    expect(ctx.done).toEqual(["maya:1:job-1"]);
    await expect(jobs.run(ctx, "nope" as never, null as never)).rejects.toThrow("unknown job");
    await expect(jobs.run(ctx, "greet", { name: 42 } as never)).rejects.toThrow(
      "does not match its declared schema",
    );
    expect(() => jobs.maxAttempts("nope")).toThrow("unknown job");
    expect(assertJobsDeclaration(jobs)).toBe(jobs);
    expect(() => assertJobsDeclaration({})).toThrow("must be the result of defineJobs");
    expect(() => assertJobsDeclaration(null)).toThrow("must be the result of defineJobs");
  });

  it("rejects invalid declarations", () => {
    const tick = { handler: () => {}, payload: v.null() };
    expect(() => defineJobs(null as never)).toThrow("options must be an object");
    expect(() => defineJobs({ jobs: {} })).toThrow("at least one job");
    expect(() => defineJobs({ jobs: { a: tick }, extra: 1 } as never)).toThrow("unknown field");
    expect(() => defineJobs({ jobs: { "1bad": tick } })).toThrow("must start with a letter");
    expect(() => defineJobs({ jobs: { a: () => {} } as never })).toThrow(
      "must declare { payload, handler }",
    );
    expect(() => defineJobs({ jobs: { a: { handler: () => {} } } as never })).toThrow(
      "must declare a payload schema",
    );
    expect(() =>
      defineJobs({ jobs: { a: { handler: () => {}, payload: v.optional(v.string()) } } }),
    ).toThrow("must not be v.optional");
    expect(() => defineJobs({ jobs: { a: { handler: 42, payload: v.null() } } as never })).toThrow(
      "handler must be a function",
    );
    expect(() => defineJobs({ jobs: { a: { ...tick, nope: 1 } } as never })).toThrow(
      "unknown field",
    );
    expect(() => defineJobs({ jobs: { a: { ...tick, maxAttempts: 0 } } })).toThrow(
      "maxAttempts must be",
    );
    expect(() => defineJobs({ jobs: { a: { ...tick, retryDelayMs: -1 } } })).toThrow(
      "retryDelayMs must be",
    );
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [{ cron: "0 * * * *", job: "b", payload: null, timeZone: "UTC" }] as never,
      }),
    ).toThrow("undeclared job");
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [{ cron: "bad", job: "a", payload: null, timeZone: "UTC" }],
      }),
    ).toThrow("must have five fields");
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [
          { cron: "0 * * * *", job: "a", payload: null, timeZone: "UTC", nope: 1 } as never,
        ],
      }),
    ).toThrow("unknown field");
    expect(() => defineJobs({ jobs: { a: tick }, schedules: [42 as never] })).toThrow(
      "schedule must be an object",
    );
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [{ cron: "0 * * * *", job: "a", payload: null } as never],
      }),
    ).toThrow('job schedule timeZone must be "UTC"');
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [{ cron: "0 * * * *", job: "a", payload: null, timeZone: 9 } as never],
      }),
    ).toThrow('job schedule timeZone must be "UTC"');
    expect(() =>
      defineJobs({
        jobs: { a: tick },
        schedules: [
          { cron: "0 * * * *", job: "a", payload: null, timeZone: "Asia/Tokyo" } as never,
        ],
      }),
    ).toThrow('timeZone "Asia/Tokyo" is not supported');
    expect(() =>
      defineJobs({
        jobs: {
          a: { handler: () => {}, payload: v.object({ name: v.string() }) },
        },
        schedules: [
          { cron: "0 * * * *", job: "a", payload: { name: 42 } as never, timeZone: "UTC" },
        ],
      }),
    ).toThrow("does not match its declared schema");
  });
});

describe("schedule payload snapshot", () => {
  it("snapshots schedule payloads at declaration time", async () => {
    const payload = { name: "hourly" },
      ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: (c: Ctx, p) => {
              c.done.push(p.name);
            },
            payload: v.object({ name: v.string() }),
          },
        },
        schedules: [{ cron: "0 * * * *", job: "greet", payload, timeZone: "UTC" }],
      });
    payload.name = "mutated";
    const queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    await handleScheduled({
      cron: "0 * * * *",
      ctx: () => ({ ...ctx, jobQueue: queue }),
      jobs,
      scheduledAt: new Date("2026-12-15T11:00:00Z"),
    });
    await queue.drain();
    expect(ctx.done).toEqual(["hourly"]);
    expect(jobs.schedules[0]?.payload).toEqual({ name: "hourly" });
  });
});

describe("split cron triggers", () => {
  it("runs a both-restricted schedule once when both triggers fire", async () => {
    const ctx: Ctx = { done: [] },
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: (c: Ctx) => {
              c.done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [{ cron: "0 9 1 * 1", job: "greet", payload: null, timeZone: "UTC" }],
      }),
      queue = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      scheduledAt = new Date("2026-06-01T09:00:00Z");
    await handleScheduled({
      cron: "0 9 1 * *",
      ctx: () => ({ ...ctx, jobQueue: queue }),
      jobs,
      scheduledAt,
    });
    await handleScheduled({
      cron: "0 9 * * 2",
      ctx: () => ({ ...ctx, jobQueue: queue }),
      jobs,
      scheduledAt,
    });
    await queue.drain();
    expect(ctx.done).toEqual(["ran"]);
  });
});

describe("assertJobsDeclaration", () => {
  it("rejects hand-made declarations whose schedules lack the declared shape", () => {
    const handMade = {
      has: () => true,
      idempotency: () => null,
      names: ["greet"],
      preparePayload: () => ({ canonical: "null", payload: null }),
      run: async () => {},
    };
    for (const schedules of [
      [42],
      [{ cron: 0, job: "greet", payload: null, timeZone: "UTC" }],
      [{ cron: "0 * * * *", job: 42, payload: null, timeZone: "UTC" }],
      [{ cron: "0 * * * *", job: "greet", payload: null }],
      [{ cron: "0 * * * *", job: "greet", payload: null, timeZone: "Asia/Tokyo" }],
    ]) {
      expect(() => assertJobsDeclaration({ ...handMade, schedules })).toThrow(
        "must be the result of defineJobs",
      );
    }
  });
});

describe("memory job queue", () => {
  it("processes, retries, and dead-letters jobs", async () => {
    const ctx: Ctx = { done: [] };
    let attempts = 0;
    const jobs = defineJobs({
      jobs: {
        flaky: {
          handler: (c: Ctx) => {
            attempts += 1;
            if (attempts < 3) {
              throw new Error("not yet");
            }
            c.done.push("flaky");
          },
          maxAttempts: 3,
          payload: v.null(),
          retryDelayMs: 1,
        },
        greet: {
          handler: (c: Ctx, payload) => {
            c.done.push(payload.name);
          },
          payload: v.object({ name: v.string() }),
        },
        hopeless: {
          handler: () => {
            throw new TypeError("always");
          },
          maxAttempts: 2,
          payload: v.object({ x: v.number() }),
          retryDelayMs: 1,
        },
        stringThrow: {
          handler: () => {
            const failure: unknown = "nope";
            throw failure;
          },
          maxAttempts: 1,
          payload: v.null(),
        },
      },
    });
    const queue = createMemoryJobQueue({ ctx: () => ctx, jobs });
    expect(queue.delayPolicy).toEqual({ maxDelayMs: 2_147_483_647, rounding: "exact" });
    await queue.drain();
    const enqueued = await queue.enqueue("greet", { name: "maya" });
    expect(enqueued).toMatchObject({ effectiveDelayMs: 0, kind: "enqueued" });
    expect(enqueued.id).toBeTruthy();
    await queue.enqueue("flaky", null);
    await queue.enqueue("hopeless", { x: 1 }, { id: "fixed" });
    const delayed = await queue.enqueue("greet", { name: "later" }, { delayMs: 5 });
    expect(delayed).toMatchObject({ effectiveDelayMs: 5, kind: "enqueued" });
    await queue.enqueue("stringThrow", null);
    await queue.drain();
    expect(ctx.done.toSorted()).toEqual(["flaky", "later", "maya"]);
    expect(queue.pendingCount()).toBe(0);
    expect(queue.deadLetters()).toContainEqual({
      attempts: 2,
      deadAt: expect.any(String),
      errorName: "TypeError",
      id: "fixed",
      idempotencyKey: null,
      name: "hopeless",
      payload: { x: 1 },
      scheduleId: null,
      scheduledAt: null,
    });
    expect(queue.deadLetters().map((letter) => letter.errorName)).toContain("UnknownError");
    await expect(queue.enqueue("nope" as never, null as never)).rejects.toThrow("unknown job");
    await expect(queue.enqueue("greet", { name: "x" }, { delayMs: -1 })).rejects.toThrow("delayMs");
    await expect(queue.enqueue("greet", { name: "x" }, { delayMs: 2_147_483_648 })).rejects.toThrow(
      "must not exceed 2147483647",
    );
    await expect(queue.enqueue("greet", { name: "x" }, { id: "" })).rejects.toThrow("id must be");
    await expect(queue.enqueue("greet", { name: 42 } as never)).rejects.toThrow(
      "does not match its declared schema",
    );
  });

  it("bounds concurrency and pending entries", async () => {
    const ctx: Ctx = { done: [] };
    const jobs = defineJobs({
      jobs: {
        wait: {
          handler: async (c: Ctx, payload) => {
            await new Promise((resolve) => {
              setTimeout(resolve, 10);
            });
            c.done.push(payload.name);
          },
          payload: v.object({ name: v.string() }),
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
