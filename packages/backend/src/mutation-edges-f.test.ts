import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  createSseEventValidationError,
  formatSseEvent,
  isSseEventValidationError,
  sseResponse,
  typedSseResponse,
  type SseEventValidationError,
} from "./sse.ts";

describe("formatSseEvent", () => {
  it("formats single-line and multi-line data exactly", () => {
    expect(formatSseEvent({ data: "hello" })).toBe("data: hello\n\n");
    expect(formatSseEvent({ data: "a\r\nb\rc\nd", event: "tick", id: "1", retry: 0 })).toBe(
      "event: tick\nid: 1\nretry: 0\ndata: a\ndata: b\ndata: c\ndata: d\n\n",
    );
  });

  it("rejects unsafe fields and retry values with exact messages", () => {
    expect(() => formatSseEvent({ data: "x", event: "a\nb" })).toThrow(
      "sse event must not contain CR, LF, or NUL",
    );
    expect(() => formatSseEvent({ data: "x", id: 42 as never })).toThrow(
      "sse id must not contain CR, LF, or NUL",
    );
    expect(() => formatSseEvent({ data: "x", retry: -1 })).toThrow(
      "sse retry must be a non-negative integer",
    );
    expect(() => formatSseEvent({ data: "x", retry: "5" as never })).toThrow(
      "sse retry must be a non-negative integer",
    );
  });
});

describe("SseEventValidationError message", () => {
  it("joins issue messages for named and unnamed events", () => {
    const issues = [
      { code: "a", message: "first problem", path: [] },
      { code: "b", message: "second problem", path: [] },
    ] as never;
    expect(createSseEventValidationError("tick", issues).message).toBe(
      'sse event "tick" failed validation and was dropped: first problem; second problem',
    );
    expect(createSseEventValidationError(null, issues).message).toBe(
      "an sse event failed validation and was dropped: first problem; second problem",
    );
    const created = createSseEventValidationError("tick", issues);
    expect(created.kind).toBe("sse-event-validation");
    expect(isSseEventValidationError(created)).toBe(true);
    expect(isSseEventValidationError(new Error("plain"))).toBe(false);
    expect(isSseEventValidationError("sse-event-validation")).toBe(false);
    const forgedIssues = Object.assign(new Error("forged"), {
      issues: "nope",
      kind: "sse-event-validation",
    });
    expect(isSseEventValidationError(forgedIssues)).toBe(false);
    const forgedKind = Object.assign(new Error("forged"), { issues: [], kind: "other" });
    expect(isSseEventValidationError(forgedKind)).toBe(false);
    const kindOnly = Object.assign(new Error("forged"), { kind: "sse-event-validation" });
    expect(isSseEventValidationError(kindOnly)).toBe(false);
  });
});

async function collect(response: Response): Promise<string> {
  return response.text();
}

async function* invalidSource(): AsyncGenerator {
  yield 42;
  yield { data: {}, event: 42 };
  yield { data: {}, event: "tick", id: "a\nb" };
  yield { data: {}, event: "tick", retry: -1 };
  yield { data: { n: 1 }, event: "tick", retry: 0 };
}

async function* errorSource(): AsyncGenerator {
  yield { data: { n: 1 }, event: "tick" };
  throw new Error("source broke");
}

describe("typedSseResponse invalid events", () => {
  it("reports each invalid shape with its issue path and code", async () => {
    const errors: SseEventValidationError[] = [];
    const response = typedSseResponse({ tick: v.object({ n: v.number() }) }, invalidSource(), {
      onInvalidEvent: (error) => errors.push(error),
    });
    await expect(collect(response)).resolves.toBe('event: tick\nretry: 0\ndata: {"n":1}\n\n');
    expect(errors.map((error) => error.issues[0]?.code)).toEqual([
      "not_an_event",
      "invalid_event_name",
      "invalid_id",
      "invalid_retry",
    ]);
    expect(errors.map((error) => error.issues[0]?.path)).toEqual([
      [],
      ["event"],
      ["id"],
      ["retry"],
    ]);
    expect(errors[0]?.issues[0]?.message).toContain("event");
    expect(errors[0]?.issues[0]?.params).toEqual({ field: "event" });
    expect(errors[1]?.issues[0]?.params).toEqual({ field: "event" });
    expect(errors[2]?.issues[0]?.message).toContain("id");
    expect(errors[3]?.issues[0]?.message).toContain("retry");
  });

  it("reports stream failures and emits the declared error event", async () => {
    const errors: SseEventValidationError[] = [];
    const response = typedSseResponse({ tick: v.object({ n: v.number() }) }, errorSource(), {
      errorSchema: v.object({ code: v.literal("stream_error"), message: v.string() }),
      onInvalidEvent: (error) => errors.push(error),
    });
    await expect(collect(response)).resolves.toBe(
      'event: tick\ndata: {"n":1}\n\nevent: error\ndata: {"code":"stream_error","message":"the event stream failed"}\n\n',
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.event).toBe("error");
    expect(errors[0]?.issues).toEqual([
      {
        code: "stream_error",
        message: "the event stream failed: source broke",
        params: { cause: "source broke" },
        path: [],
      },
    ]);
  });
});

describe("sseResponse cancellation", () => {
  it("waits for the iterator to return on cancel", async () => {
    let returned = false;
    const iterable: AsyncIterable<{ data: string }> = {
      [Symbol.asyncIterator](): AsyncIterator<{ data: string }> {
        return {
          next: async () => ({ done: false, value: { data: "x" } }),
          return: async () => {
            await new Promise((resolvePromise) => {
              setTimeout(resolvePromise, 20);
            });
            returned = true;
            return { done: true, value: undefined };
          },
        };
      },
    };
    const response = sseResponse(iterable);
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    expect(returned).toBe(true);
  });
});
