import { describe, expect, it, vi } from "vite-plus/test";
import { defineJobs } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { resolveConfig } from "./config.ts";
import { createWorker } from "./server/cloudflare.ts";
import { fakeEntry } from "./runtime.test-helpers.ts";

const nullPayload = v.null();

function hopelessWorker(deadLetterQueue: false | undefined, maxAttempts: number) {
  const jobs = defineJobs({
    jobs: {
      hopeless: {
        handler: () => {
          throw new Error("always");
        },
        maxAttempts,
        payload: nullPayload,
      },
    },
    ...(deadLetterQueue === undefined
      ? {}
      : {
          queue: {
            workers: {
              binding: "JOBS",
              consumer: { deadLetterQueue },
              transport: "cloudflare" as const,
            },
          },
        }),
  });
  return createWorker({
    config: resolveConfig({ title: "jobs" }),
    entry: fakeEntry({ getCtx: async () => ({ done: [] }), jobs }),
    hasError: false,
    hasNotfound: false,
    pages: [],
  });
}

describe("worker dead letter queue", () => {
  it("logs final queue failures and preserves their bodies in the dead letter queue", async () => {
    const worker = hopelessWorker(undefined, 2),
      events: string[] = [],
      dead: unknown[] = [],
      message = (body: unknown, attempts: number) => ({
        ack: () => events.push(`ack:${attempts}`),
        attempts,
        body,
        retry: () => events.push(`retry:${attempts}`),
      }),
      spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await worker.queue(
        {
          messages: [
            message({ name: "hopeless", payload: null }, 1),
            message({ name: "hopeless", payload: null }, 2),
            message("garbage", 1),
          ],
          queue: "jobs",
        },
        {
          JOBS_DLQ: {
            send: async (body: unknown) => {
              dead.push(body);
            },
          },
        },
        { waitUntil: (): void => {} },
      );
      expect(events.toSorted()).toEqual(["ack:1", "ack:2", "retry:1"]);
      expect(dead.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
        [{ name: "hopeless", payload: null }, "garbage"].toSorted((a, b) =>
          JSON.stringify(a).localeCompare(JSON.stringify(b)),
        ),
      );
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenCalledWith('queue job "hopeless" failed', expect.any(Error));
      expect(spy).toHaveBeenCalledWith("queue message failed", expect.any(TypeError));
    } finally {
      spy.mockRestore();
    }
  });

  it("retries final failures without the generated dead letter binding and acks when it is disabled", async () => {
    const events: string[] = [],
      message = () => ({
        ack: () => events.push("ack"),
        attempts: 1,
        body: { name: "hopeless", payload: null },
        retry: () => events.push("retry"),
      }),
      spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await hopelessWorker(undefined, 1).queue(
        { messages: [message()], queue: "jobs" },
        {},
        { waitUntil: (): void => {} },
      );
      await hopelessWorker(false, 1).queue(
        { messages: [message()], queue: "jobs" },
        {},
        { waitUntil: (): void => {} },
      );
      expect(events).toEqual(["retry", "ack"]);
    } finally {
      spy.mockRestore();
    }
  });
});
