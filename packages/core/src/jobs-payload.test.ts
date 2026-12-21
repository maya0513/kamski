import { makeSchema, v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryJobQueue,
  defineJobs,
  isJobPayloadError,
  MAX_JOB_MESSAGE_BYTES,
} from "./jobs.ts";
import { createQueueProducer, handleQueueBatch } from "./jobs-cloudflare.ts";

function jobsWith(payload: ReturnType<typeof v.string>) {
  return defineJobs({
    jobs: {
      work: { handler: () => {}, payload },
    },
  });
}

describe("job payload canonical form", () => {
  it("normalizes a missing payload to null on both transports", async () => {
    const seen: unknown[] = [],
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: (_ctx: null, payload) => {
              seen.push(payload);
            },
            payload: v.null(),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs }),
      sent: unknown[] = [],
      producer = createQueueProducer(
        {
          send: async (body) => {
            sent.push(body);
          },
        },
        jobs,
      );
    await queue.enqueue("tick", undefined as never);
    await queue.drain();
    await producer.enqueue("tick", undefined as never);
    await handleQueueBatch({
      batch: {
        messages: [
          { ack: () => {}, attempts: 1, body: { name: "tick" }, retry: () => {} },
          { ack: () => {}, attempts: 1, body: { name: "tick", payload: null }, retry: () => {} },
        ],
        queue: "jobs",
      },
      ctx: () => null,
      jobs,
    });
    expect(seen).toEqual([null, null, null]);
    expect(sent).toEqual([{ id: expect.any(String), name: "tick", payload: null }]);
  });

  it("snapshots payloads so later mutation does not reach the handler", async () => {
    const seen: string[] = [],
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: (_ctx: null, payload) => {
              seen.push(payload.name);
              payload.name = "handler mutation";
            },
            payload: v.object({ name: v.string() }),
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs }),
      payload = { name: "maya" };
    await queue.enqueue("greet", payload, { delayMs: 5 });
    payload.name = "mutated";
    await queue.drain();
    expect(seen).toEqual(["maya"]);
  });

  it("rejects payloads that are not JSON data", async () => {
    const anyPayload = makeSchema<unknown>((value) => ({ ok: true, value })),
      jobs = defineJobs({
        jobs: {
          work: { handler: () => {}, payload: anyPayload },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs }),
      circular: Record<string, unknown> = {};
    circular.self = circular;
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = "x";
    const extra = ["x"] as unknown[] & { note?: string };
    extra.note = "dropped";
    const symbolKeyed: Record<PropertyKey, unknown> = { [Symbol("s")]: 1 };
    const symbolArray = ["x"];
    Object.defineProperty(symbolArray, Symbol("s"), { value: 1 });
    const cases: [unknown, string][] = [
      [() => {}, "is not JSON data"],
      [Symbol("s"), "is not JSON data"],
      [10n, "is not JSON data"],
      [Number.POSITIVE_INFINITY, "not a finite JSON number"],
      [new Date(), "not a plain JSON object"],
      [new Map(), "not a plain JSON object"],
      [circular, "is circular"],
      [sparse, "is missing"],
      [extra, "non-index field"],
      [symbolKeyed, "symbol field"],
      [symbolArray, "symbol field"],
      [{ nested: undefined }, "is not JSON data"],
      ["\uD800", "lone surrogates"],
      ["\uDC00", "lone surrogates"],
      ["\uD800x", "lone surrogates"],
      [{ "\uD800": 1 }, "lone surrogates"],
    ];
    await Promise.all(
      cases.map(async ([payload, detail]) => {
        await expect(queue.enqueue("work", payload)).rejects.toThrow(detail);
      }),
    );
    const shared = { x: 1 };
    await queue.enqueue("work", {
      a: shared,
      b: shared,
      list: [1, "two", null, true, false],
      pair: "\uD83D\uDE00",
      zero: -0,
    });
    await queue.drain();
    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto.ok = true;
    await queue.enqueue("work", nullProto);
    await queue.drain();
    const customArray = ["x"];
    Object.setPrototypeOf(customArray, null);
    await expect(queue.enqueue("work", customArray)).rejects.toThrow("not a plain JSON array");
  });

  it("rejects payloads nested too deeply", async () => {
    const anyPayload = makeSchema<unknown>((value) => ({ ok: true, value })),
      jobs = defineJobs({ jobs: { work: { handler: () => {}, payload: anyPayload } } }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs });
    let deep: unknown = null;
    for (let index = 0; index < 200; index += 1) {
      deep = [deep];
    }
    await expect(queue.enqueue("work", deep)).rejects.toThrow("nests deeper");
  });
});

describe("job payload validation", () => {
  it("enforces the message size limit on payload and envelope", async () => {
    const jobs = jobsWith(v.string()),
      queue = createMemoryJobQueue({ ctx: () => null, jobs }),
      producer = createQueueProducer({ send: async () => {} }, jobs);
    await expect(queue.enqueue("work", "x".repeat(MAX_JOB_MESSAGE_BYTES))).rejects.toThrow(
      "over the 131072 byte job message limit",
    );
    await expect(
      producer.enqueue("work", "x".repeat(MAX_JOB_MESSAGE_BYTES - 100), {
        id: "i".repeat(200),
      }),
    ).rejects.toThrow("message is over the 131072 byte job message limit");
    const accepted = await queue.enqueue("work", "x".repeat(MAX_JOB_MESSAGE_BYTES - 100));
    expect(accepted.id).toBeTruthy();
    await queue.drain();
  });

  it("rejects transform schemas whose output is not the wire payload", async () => {
    const coerced = defineJobs({
        jobs: { work: { handler: () => {}, payload: v.coerce.number() } },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs: coerced });
    await expect(queue.enqueue("work", "42" as never)).rejects.toThrow(
      "schema output does not match the schema itself",
    );
    const doubling = makeSchema<number>((value) =>
        typeof value === "number" ? { ok: true, value: value * 2 } : { ok: false, issues: [] },
      ),
      transformed = defineJobs({
        jobs: { work: { handler: () => {}, payload: doubling } },
      }),
      transformedQueue = createMemoryJobQueue({ ctx: () => null, jobs: transformed });
    await expect(transformedQueue.enqueue("work", 21)).rejects.toThrow(
      "schema output does not match the schema itself",
    );
  });

  it("wraps schema failures as deterministic payload errors", async () => {
    const throwing = makeSchema<string>(() => {
        throw new Error("schema exploded");
      }),
      throwingJobs = defineJobs({ jobs: { work: { handler: () => {}, payload: throwing } } }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs: throwingJobs });
    await expect(queue.enqueue("work", "x")).rejects.toThrow("schema threw instead of validating");
    const throwingUnknown = makeSchema<string>(() => {
        const failure: unknown = "nope";
        throw failure;
      }),
      unknownJobs = defineJobs({
        jobs: { work: { handler: () => {}, payload: throwingUnknown } },
      }),
      unknownQueue = createMemoryJobQueue({ ctx: () => null, jobs: unknownJobs });
    await expect(unknownQueue.enqueue("work", "x")).rejects.toThrow("unknown error");
    let calls = 0;
    const flakySchema = makeSchema<string>((value) => {
        calls += 1;
        if (calls === 2) {
          throw new Error("second look");
        }
        return { ok: true, value: value as string };
      }),
      flakyJobs = defineJobs({ jobs: { work: { handler: () => {}, payload: flakySchema } } }),
      flakyQueue = createMemoryJobQueue({ ctx: () => null, jobs: flakyJobs });
    await expect(flakyQueue.enqueue("work", "x")).rejects.toThrow(
      "schema output does not match the schema itself",
    );
    expect(isJobPayloadError(new Error("plain"))).toBe(false);
    expect(isJobPayloadError("nope")).toBe(false);
    const failure = await queue.enqueue("work", "x").catch((error: unknown) => error);
    expect(isJobPayloadError(failure)).toBe(true);
  });

  it("dead-letters a payload that fails validation at run time without retrying", async () => {
    let validations = 0,
      handlerCalls = 0;
    const stateful = makeSchema<string>((value) => {
        validations += 1;
        return validations <= 2
          ? { ok: true, value: value as string }
          : {
              ok: false,
              issues: [{ code: "gone", message: "no longer valid", path: [] }],
            };
      }),
      jobs = defineJobs({
        jobs: {
          work: {
            handler: () => {
              handlerCalls += 1;
            },
            maxAttempts: 3,
            payload: stateful,
            retryDelayMs: 1,
          },
        },
      }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs });
    await queue.enqueue("work", "x", { id: "stateful-1" });
    await queue.drain();
    expect(handlerCalls).toBe(0);
    expect(queue.deadLetters()).toEqual([
      {
        attempts: 1,
        deadAt: expect.any(String),
        errorName: "JobPayloadError",
        id: "stateful-1",
        idempotencyKey: null,
        name: "work",
        payload: "x",
        scheduleId: null,
        scheduledAt: null,
      },
    ]);
  });

  it("rejects invalid enqueue options", async () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } }),
      queue = createMemoryJobQueue({ ctx: () => null, jobs });
    await expect(queue.enqueue("tick", null, null as never)).rejects.toThrow(
      "enqueue options must be an object",
    );
    await expect(queue.enqueue("tick", null, { nope: 1 } as never)).rejects.toThrow(
      "unknown field",
    );
    await expect(queue.enqueue("tick", null, { delayMs: "5" as never })).rejects.toThrow(
      "delayMs must be",
    );
    await expect(queue.enqueue("tick", null, { delayMs: 1.5 })).rejects.toThrow("delayMs must be");
    await expect(queue.enqueue("tick", null, { id: 42 as never })).rejects.toThrow("id must be");
  });
});
