import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createJobQueueRuntime } from "./job-runtime.ts";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
  wrapJobProducer,
  type JobProducer,
  type JobsOptions,
} from "./jobs.ts";
import { createQueueProducer } from "./jobs-cloudflare.ts";

interface Ctx {
  done: string[];
  gate: Promise<void>;
  started(): void;
}

function gatedCtx(): {
  ctx: Ctx;
  gate: PromiseWithResolvers<undefined>;
  started: Promise<undefined>;
} {
  const gate = Promise.withResolvers<undefined>(),
    started = Promise.withResolvers<undefined>();
  return {
    ctx: {
      done: [],
      gate: gate.promise,
      started: () => {
        started.resolve(undefined);
      },
    },
    gate,
    started: started.promise,
  };
}
const schedule = {
  cron: "0 * * * *",
  id: "hourly",
  job: "tick",
  overlap: "skip",
  payload: null,
  timeZone: "UTC",
} as const;
function tickJobs(
  extra: {
    dedupeStore?: ReturnType<typeof createMemoryJobDedupeStore>;
    queue?: JobsOptions<Ctx, { hopeless: null; tick: null }>["queue"];
  } = {},
) {
  return defineJobs({
    ...(extra.dedupeStore === undefined ? {} : { dedupeStore: extra.dedupeStore }),
    ...(extra.queue === undefined ? {} : { queue: extra.queue }),
    jobs: {
      hopeless: {
        handler: () => {
          throw new Error("always");
        },
        maxAttempts: 1,
        payload: v.null(),
      },
      tick: {
        handler: async (ctx: Ctx, _payload, job) => {
          ctx.done.push(`${job.scheduleId}:${job.scheduledAt?.toISOString() ?? "null"}`);
          ctx.started();
          await ctx.gate;
        },
        payload: v.null(),
      },
    },
    schedules: [schedule],
  });
}
function sendOnlyProducer<Payloads extends Record<string, unknown>>(
  calls: unknown[],
): JobProducer<Payloads> {
  return {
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
}
function runtimeWithProducer(producer: unknown) {
  const jobs = tickJobs({
    queue: { node: { producer: () => producer as never, transport: "custom" } },
  });
  return createJobQueueRuntime({
    ctx: async () => gatedCtx().ctx,
    env: undefined,
    jobs,
    runtime: "node",
  });
}

const producerFields = [
    "deadLetters",
    "delayPolicy",
    "drain",
    "enqueue",
    "enqueueOccurrence",
    "pendingCount",
  ],
  completeProducer = (): Record<string, unknown> => ({ ...sendOnlyProducer([]) });

describe("job producer contract", () => {
  it("declares every hook on the memory and Cloudflare producers", () => {
    const jobs = tickJobs(),
      memory = createMemoryJobQueue({ ctx: () => gatedCtx().ctx, jobs }),
      cloudflare = createQueueProducer({ send: async () => {} }, jobs);
    expect(Object.keys(memory).toSorted()).toEqual(producerFields);
    expect(Object.keys(cloudflare).toSorted()).toEqual(producerFields);
    expect(typeof memory.deadLetters).toBe("function");
    expect(typeof memory.drain).toBe("function");
    expect(typeof memory.enqueueOccurrence).toBe("function");
    expect(typeof memory.pendingCount).toBe("function");
    expect(cloudflare.deadLetters).toBeNull();
    expect(cloudflare.drain).toBeNull();
    expect(cloudflare.pendingCount).toBeNull();
    expect(typeof cloudflare.enqueueOccurrence).toBe("function");
  });

  it("keeps drain, dead letters, pending counts, and occurrence overlap through wrapJobProducer", async () => {
    const { ctx, gate, started } = gatedCtx(),
      enqueued: string[] = [],
      jobs = tickJobs({
        queue: {
          node: {
            producer: (args) => {
              const inner = createMemoryJobQueue({
                ctx: async () => args.ctx(),
                jobs: args.jobs,
              });
              return wrapJobProducer(inner, {
                enqueue: async (name, payload, options) => {
                  enqueued.push(name);
                  return inner.enqueue(name, payload, options);
                },
              });
            },
            transport: "custom",
          },
        },
      }),
      runtime = createJobQueueRuntime({
        ctx: async () => ctx,
        env: undefined,
        jobs,
        runtime: "node",
      }),
      firedCtx = { ...ctx, jobQueue: runtime.queue },
      first = await fireScheduledOccurrence({
        ctx: firedCtx,
        jobs,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T11:00:00Z"),
      });
    expect(first.kind).toBe("enqueued");
    await started;
    const overlapped = await fireScheduledOccurrence({
      ctx: firedCtx,
      jobs,
      schedule: jobs.schedules[0] as never,
      scheduledAt: new Date("2026-12-15T12:00:00Z"),
    });
    expect(overlapped.kind).toBe("skipped-overlap");
    await runtime.queue.enqueue("hopeless", null, { id: "dead" });
    expect(enqueued).toEqual(["hopeless"]);
    expect(runtime.pendingCount?.()).toBe(1);
    gate.resolve(undefined);
    await runtime.drain?.();
    expect(ctx.done).toEqual(["hourly:2026-12-15T11:00:00.000Z"]);
    expect(runtime.pendingCount?.()).toBe(0);
    expect(runtime.deadLetters?.().map((letter) => letter.id)).toEqual(["dead"]);
  });

  it("preserves null hooks and applies only the declared overrides when wrapping", async () => {
    const jobs = tickJobs(),
      sent: unknown[] = [],
      cloudflare = wrapJobProducer(
        createQueueProducer(
          {
            send: async (body: unknown) => {
              sent.push(body);
            },
          },
          jobs,
        ),
        { delayPolicy: { maxDelayMs: 1000, rounding: "exact" } },
      );
    expect(cloudflare.delayPolicy).toEqual({ maxDelayMs: 1000, rounding: "exact" });
    expect(cloudflare.deadLetters).toBeNull();
    expect(cloudflare.drain).toBeNull();
    expect(cloudflare.pendingCount).toBeNull();
    const fired = await fireScheduledOccurrence({
      ctx: gatedCtx().ctx,
      jobs,
      queue: cloudflare,
      schedule: jobs.schedules[0] as never,
      scheduledAt: new Date("2026-12-15T11:00:00Z"),
    });
    expect(fired.kind).toBe("enqueued");
    expect(sent).toEqual([
      {
        id: "hourly@2026-12-15T11:00:00.000Z",
        name: "tick",
        occurrence: { scheduleId: "hourly", scheduledTime: Date.parse("2026-12-15T11:00:00Z") },
        payload: null,
      },
    ]);
    const calls: unknown[] = [],
      sendOnly = wrapJobProducer(sendOnlyProducer(calls));
    expect(sendOnly.deadLetters).toBeNull();
    expect(sendOnly.drain).toBeNull();
    expect(sendOnly.enqueueOccurrence).toBeNull();
    expect(sendOnly.pendingCount).toBeNull();
    expect(sendOnly.delayPolicy).toEqual({ maxDelayMs: 0, rounding: "exact" });
    await sendOnly.enqueue("tick", null, { id: "one" });
    expect(calls).toEqual([{ name: "tick", options: { id: "one" }, payload: null }]);
  });
});

describe("job producer validation", () => {
  it("rejects malformed wrapJobProducer arguments", () => {
    const producer = sendOnlyProducer([]);
    expect(() => wrapJobProducer(producer, { drain: null } as never)).toThrow(
      'unknown field "drain"',
    );
    expect(() => wrapJobProducer(producer, { enqueue: "x" } as never)).toThrow(
      "overrides enqueue must be a function",
    );
    expect(() => wrapJobProducer(producer, null as never)).toThrow(
      "overrides must be an object declaring only enqueue and delayPolicy",
    );
    expect(() =>
      wrapJobProducer(producer, { delayPolicy: { maxDelayMs: -1, rounding: "exact" } }),
    ).toThrow("delayPolicy maxDelayMs must be a non-negative integer");
    const missingDrain = Object.fromEntries(
      Object.entries(completeProducer()).filter(([key]) => key !== "drain"),
    );
    expect(() => wrapJobProducer(missingDrain as never)).toThrow('missing the "drain" field');
  });

  it("rejects a hand-wrapped producer missing any declared field at startup", () => {
    for (const field of producerFields) {
      const producer = Object.fromEntries(
        Object.entries(completeProducer()).filter(([key]) => key !== field),
      );
      expect(() => runtimeWithProducer(producer), field).toThrow(TypeError);
      expect(() => runtimeWithProducer(producer), field).toThrow(`missing the "${field}" field`);
      expect(() => runtimeWithProducer(producer), field).toThrow("wrapJobProducer");
    }
    expect(() =>
      runtimeWithProducer({
        delayPolicy: { maxDelayMs: 0, rounding: "exact" },
        enqueue: async () => ({ effectiveDelayMs: 0, id: "x", kind: "enqueued" }),
      }),
    ).toThrow('missing the "deadLetters" field');
    expect(() => runtimeWithProducer(completeProducer())).not.toThrow();
  });

  it("rejects unknown keys, malformed hooks, and malformed delay policies at startup", () => {
    expect(() => runtimeWithProducer(null)).toThrow("must be a job producer object");
    expect(() => runtimeWithProducer(42)).toThrow("must be a job producer object");
    expect(() => runtimeWithProducer({ ...completeProducer(), extra: 1 })).toThrow(
      'unknown field "extra"',
    );
    expect(() => runtimeWithProducer({ ...completeProducer(), enqueue: "x" })).toThrow(
      "enqueue must be a function",
    );
    for (const field of ["deadLetters", "drain", "enqueueOccurrence", "pendingCount"]) {
      expect(() => runtimeWithProducer({ ...completeProducer(), [field]: "x" }), field).toThrow(
        `${field} must be a function or null`,
      );
    }
    for (const delayPolicy of [
      null,
      { maxDelayMs: 0, rounding: "exact", extra: 1 },
      { rounding: "exact" },
      { maxDelayMs: -1, rounding: "exact" },
      { maxDelayMs: 1.5, rounding: "exact" },
      { maxDelayMs: "0", rounding: "exact" },
      { maxDelayMs: 0 },
      { maxDelayMs: 0, rounding: "floor" },
    ]) {
      expect(() => runtimeWithProducer({ ...completeProducer(), delayPolicy })).toThrow(
        /delayPolicy/u,
      );
    }
  });
});

describe("job producer occurrence fallback", () => {
  it("runs a send-only producer with explicit null hooks", async () => {
    const calls: unknown[] = [],
      jobs = tickJobs({
        queue: { node: { producer: () => sendOnlyProducer(calls), transport: "custom" } },
      }),
      runtime = createJobQueueRuntime({
        ctx: async () => ({}),
        env: undefined,
        jobs,
        runtime: "node",
      });
    expect(runtime.deadLetters).toBeNull();
    expect(runtime.drain).toBeNull();
    expect(runtime.pendingCount).toBeNull();
    expect(Object.keys(runtime.queue).toSorted()).toEqual(["delayPolicy", "enqueue"]);
    const first = await fireScheduledOccurrence({
        ctx: { ...gatedCtx().ctx, jobQueue: runtime.queue } as Ctx,
        jobs,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T11:00:00Z"),
      }),
      overlapped = await fireScheduledOccurrence({
        ctx: { ...gatedCtx().ctx, jobQueue: runtime.queue } as Ctx,
        jobs,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T12:00:00Z"),
      });
    expect(first.kind).toBe("enqueued");
    expect(overlapped.kind).toBe("enqueued");
    expect(calls).toEqual(
      ["hourly@2026-12-15T11:00:00.000Z", "hourly@2026-12-15T12:00:00.000Z"].map((id) => ({
        name: "tick",
        options: { id },
        payload: null,
      })),
    );
  });

  it("falls back to a plain enqueue for an explicit enqueueOccurrence null, keeping only the dedupeStore claim", async () => {
    const calls: unknown[] = [],
      jobs = tickJobs({ dedupeStore: createMemoryJobDedupeStore() }),
      producer = sendOnlyProducer(calls),
      first = await fireScheduledOccurrence({
        ctx: gatedCtx().ctx,
        jobs,
        queue: producer,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T11:00:00Z"),
      }),
      overlapped = await fireScheduledOccurrence({
        ctx: gatedCtx().ctx,
        jobs,
        queue: producer,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T12:00:00Z"),
      }),
      duplicate = await fireScheduledOccurrence({
        ctx: gatedCtx().ctx,
        jobs,
        queue: producer,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T11:00:00Z"),
      });
    expect(first.kind).toBe("enqueued");
    expect(overlapped.kind).toBe("skipped-overlap");
    expect(duplicate.kind).toBe("duplicate");
    expect(calls).toEqual([
      { name: "tick", options: { id: "hourly@2026-12-15T11:00:00.000Z" }, payload: null },
    ]);
  });

  it("preserves scheduleId, scheduledAt, and overlap skip through the named occurrence hook", async () => {
    const { ctx, gate, started } = gatedCtx(),
      jobs = tickJobs(),
      producer = createMemoryJobQueue({ ctx: () => ctx, jobs }),
      first = await fireScheduledOccurrence({
        ctx: gatedCtx().ctx,
        jobs,
        queue: producer,
        schedule: jobs.schedules[0] as never,
        scheduledAt: new Date("2026-12-15T11:00:00Z"),
      });
    expect(first.kind).toBe("enqueued");
    await started;
    const overlapped = await fireScheduledOccurrence({
      ctx: gatedCtx().ctx,
      jobs,
      queue: producer,
      schedule: jobs.schedules[0] as never,
      scheduledAt: new Date("2026-12-15T12:00:00Z"),
    });
    expect(overlapped.kind).toBe("skipped-overlap");
    gate.resolve(undefined);
    await producer.drain();
    expect(ctx.done).toEqual(["hourly:2026-12-15T11:00:00.000Z"]);
  });
});
