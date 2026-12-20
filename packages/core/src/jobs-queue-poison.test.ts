import { describe, expect, it } from "vite-plus/test";
import { defineJobs } from "./jobs.ts";
import { handleQueueBatch, type QueueMessageLike } from "./jobs-cloudflare.ts";

describe("queue poison messages", () => {
  it("acks deterministic message defects at once and reports each one", async () => {
    const ran: string[] = [],
      jobs = defineJobs<{ ran: string[] }>({
        jobs: {
          greet: (ctx) => {
            ctx.ran.push("greet");
          },
        },
      }),
      events: string[] = [],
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
        ],
        queue: "jobs",
      },
      ctx: () => ({ ran }),
      jobs,
      onError: (error, body) => errors.push({ body, error }),
    });
    expect(events).toEqual(["ack", "ack", "ack", "ack", "ack"]);
    expect(ran).toEqual([]);
    expect(errors).toHaveLength(5);
    for (const { error } of errors) {
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain(
        "queue message does not name a declared job: declared jobs are greet",
      );
    }
    expect(errors.map(({ body }) => body)).toContain("garbage");
  });

  it("retries handler failures until maxAttempts even when the error looks deterministic", async () => {
    const jobs = defineJobs<Record<string, never>>({
        jobs: {
          hopeless: {
            handler: () => {
              throw new TypeError("always");
            },
            maxAttempts: 3,
            retryDelayMs: 1000,
          },
        },
      }),
      events: string[] = [],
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
        jobs,
        onError: (error) => errors.push(error),
      });
    };
    await deliver(1);
    await deliver(2);
    await deliver(3);
    expect(events).toEqual(["retry:1:1", "retry:2:2", "ack:3"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
  });
});
