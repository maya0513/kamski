import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineJobs } from "./jobs.ts";
import { handleQueueBatch, type QueueMessageLike } from "./jobs-cloudflare.ts";

describe("queue poison messages", () => {
  it("preserves deterministic message defects in the dead letter queue and reports each one", async () => {
    const ran: string[] = [],
      jobs = defineJobs({
        jobs: {
          greet: {
            handler: (ctx: { ran: string[] }) => {
              ctx.ran.push("greet");
            },
            payload: v.null(),
          },
        },
      }),
      events: string[] = [],
      dead: unknown[] = [],
      errors: { body: unknown; error: unknown }[] = [],
      message = (body: unknown): QueueMessageLike => ({
        ack: () => events.push("ack"),
        attempts: 1,
        body,
        retry: () => events.push("retry"),
      });
    await handleQueueBatch({
      batch: {
        messages: [
          message({ name: "undeclared", payload: null }),
          message("garbage"),
          message({ id: 42, name: "greet", payload: null }),
          message({ name: 42, payload: null }),
          message(null),
          message({ name: "greet", payload: null, extra: 1 }),
          message({ id: "", name: "greet", payload: null }),
          message({ name: "greet", payload: { wrong: true } }),
        ],
        queue: "jobs",
      },
      ctx: () => ({ ran }),
      deadLetter: {
        send: async (body) => {
          dead.push(body);
        },
      },
      jobs,
      onError: (error, body) => errors.push({ body, error }),
    });
    expect(events).toEqual(["ack", "ack", "ack", "ack", "ack", "ack", "ack", "ack"]);
    expect(dead).toEqual([
      { name: "undeclared", payload: null },
      "garbage",
      { id: 42, name: "greet", payload: null },
      { name: 42, payload: null },
      null,
      { name: "greet", payload: null, extra: 1 },
      { id: "", name: "greet", payload: null },
      { name: "greet", payload: { wrong: true } },
    ]);
    expect(ran).toEqual([]);
    expect(errors).toHaveLength(8);
    const messages = errors.map(({ error }) => (error as Error).message).join("\n");
    expect(messages).toContain(
      "queue message does not name a declared job: declared jobs are greet",
    );
    expect(messages).toContain('queue message has an unknown field "extra"');
    expect(messages).toContain("queue message id must be a non-empty string");
    expect(messages).toContain("does not match its declared schema");
    for (const { error } of errors.slice(0, 5)) {
      expect(error).toBeInstanceOf(TypeError);
    }
    expect(errors.map(({ body }) => body)).toContain("garbage");
  });

  it("retries handler failures until maxAttempts even when the error looks deterministic", async () => {
    const jobs = defineJobs({
        jobs: {
          hopeless: {
            handler: () => {
              throw new TypeError("always");
            },
            maxAttempts: 3,
            payload: v.null(),
            retryDelayMs: 1000,
          },
        },
      }),
      events: string[] = [],
      dead: unknown[] = [],
      errors: unknown[] = [],
      message = (attempts: number): QueueMessageLike => ({
        ack: () => events.push(`ack:${attempts}`),
        attempts,
        body: { name: "hopeless", payload: null },
        retry: (options) => events.push(`retry:${attempts}:${options?.delaySeconds}`),
      });
    const deliver = async (attempts: number): Promise<void> => {
      await handleQueueBatch({
        batch: { messages: [message(attempts)], queue: "jobs" },
        ctx: () => ({}),
        deadLetter: {
          send: async (body) => {
            dead.push(body);
          },
        },
        jobs,
        onError: (error) => errors.push(error),
      });
    };
    await deliver(1);
    await deliver(2);
    await deliver(3);
    expect(events).toEqual(["retry:1:1", "retry:2:2", "ack:3"]);
    expect(dead).toEqual([{ name: "hopeless", payload: null }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
  });
});
