import { describe, expect, it } from "vite-plus/test";
import {
  createSseStream,
  formatSseEvent,
  isSseEventValidationError,
  type SseEventValidationError,
  sseResponse,
  typedSseResponse,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";

async function* failingTickSource(): AsyncGenerator<{ data: number; event: "tick" }> {
  yield { data: 1, event: "tick" };
  throw new Error("source broke");
}

describe("formatSseEvent", () => {
  it("formats a data-only event", () => {
    expect(formatSseEvent({ data: "hello" })).toBe("data: hello\n\n");
  });

  it("splits multi-line data into data lines and orders the fields", () => {
    expect(formatSseEvent({ data: "hello", event: "tick", id: "7", retry: 250 })).toBe(
      "event: tick\nid: 7\nretry: 250\ndata: hello\n\n",
    );
    expect(formatSseEvent({ data: "a\nb\r\nc\rd", event: "tick", id: "7", retry: 250 })).toBe(
      "event: tick\nid: 7\nretry: 250\ndata: a\ndata: b\ndata: c\ndata: d\n\n",
    );
  });

  it("splits multi-line data without optional fields", () => {
    expect(formatSseEvent({ data: "a\nb" })).toBe("data: a\ndata: b\n\n");
  });

  it("refuses line breaks in event and id and invalid retry values", () => {
    expectPlainError(() => formatSseEvent({ data: "x", event: "a\nevent: forged" }));
    expectPlainError(() => formatSseEvent({ data: "x", id: "1\n\ndata: evil" }));
    expectPlainError(() => formatSseEvent({ data: "x", id: "a\0b" }));
    expectTypeError(() => formatSseEvent({ data: "x", event: 1 as never }));
    expectTypeError(() => formatSseEvent({ data: "x", retry: "1000" as never }));
    for (const retry of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
      expectPlainError(() => formatSseEvent({ data: "x", retry }));
    }
  });

  it("keeps empty data as one empty data line", () => {
    expect(formatSseEvent({ data: "" })).toBe("data: \n\n");
  });
});

async function readAll(response: Response): Promise<string> {
  return response.text();
}

async function* twoEvents(): AsyncGenerator<{ data: string }> {
  yield { data: "one" };
  yield await Promise.resolve({ data: "two" });
}

async function* failingEvents(): AsyncGenerator<{ data: string }> {
  yield { data: "one" };
  throw new Error("source boom");
}

describe("sseResponse", () => {
  it("streams the formatted events with SSE headers", async () => {
    const response = sseResponse(twoEvents());
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    await expect(readAll(response)).resolves.toBe("data: one\n\ndata: two\n\n");
  });

  it("propagates a failure of the event source as a stream error", async () => {
    const response = sseResponse(failingEvents());
    await expect(readAll(response)).rejects.toThrow("source boom");
  });

  it("stops pulling when the reader cancels", async () => {
    let returned = false;
    async function* events(): AsyncGenerator<{ data: string }> {
      try {
        yield { data: "one" };
        yield { data: "two" };
      } finally {
        returned = true;
      }
    }
    const response = sseResponse(events());
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await reader.cancel();
    expect(returned).toBe(true);
  });
});

describe("createSseStream", () => {
  it("sends events in order and closes cleanly", async () => {
    const stream = createSseStream();
    stream.send({ data: "first" });
    stream.send({ data: "second", event: "tick" });
    stream.close();
    stream.close();
    await expect(readAll(stream.response)).resolves.toBe(
      "data: first\n\nevent: tick\ndata: second\n\n",
    );
  });

  it("refuses to send after the reader cancels", async () => {
    const stream = createSseStream();
    await stream.response.body?.cancel();
    expect(() => {
      stream.send({ data: "late" });
    }).toThrow("the SSE stream is closed");
  });

  it("refuses to send after close", () => {
    const stream = createSseStream();
    stream.close();
    expect(() => {
      stream.send({ data: "late" });
    }).toThrow("the SSE stream is closed");
  });
});

async function* source(items: readonly unknown[]): AsyncGenerator {
  for (const item of items) {
    yield item;
  }
}

describe("typedSseResponse", () => {
  const events = {
    discovery: v.object({ find: v.string(), sector: v.string() }),
    tick: v.number(),
  };

  it("serializes validated events as JSON and strips undeclared keys", async () => {
    const invalid: SseEventValidationError[] = [],
      response = typedSseResponse(
        events,
        source([
          {
            data: {
              find: "a tooth",
              sector: "Sector 7",
              secret: "nononononononononononononononono",
            },
            event: "discovery",
          },
          { data: 3, event: "tick" },
        ]),
        (error) => {
          invalid.push(error);
        },
      );
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    await expect(readAll(response)).resolves.toBe(
      'event: discovery\ndata: {"find":"a tooth","sector":"Sector 7"}\n\nevent: tick\ndata: 3\n\n',
    );
    expect(invalid).toEqual([]);
  });

  it("passes id and retry through to the wire", async () => {
    const response = typedSseResponse(
      events,
      source([{ data: 1, event: "tick", id: "9", retry: 250 }]),
      () => {},
    );
    await expect(readAll(response)).resolves.toBe("event: tick\nid: 9\nretry: 250\ndata: 1\n\n");
  });

  it("drops an event that fails validation, reports it, and keeps streaming", async () => {
    const invalid: SseEventValidationError[] = [],
      response = typedSseResponse(
        events,
        source([
          { data: { find: "a tooth", sector: "Sector 7" }, event: "discovery" },
          { data: { find: 42, sector: "Sector 7" }, event: "discovery" },
          { data: { find: "a claw", sector: "Sector 9" }, event: "discovery" },
        ]),
        (error) => {
          invalid.push(error);
        },
      ),
      text = await readAll(response);
    expect(text).toContain("a tooth");
    expect(text).not.toContain("42");
    expect(text).toContain("a claw");
    expect(invalid).toHaveLength(1);
    const [error] = invalid;
    expect(isSseEventValidationError(error)).toBe(true);
    expect(error?.name).toBe("SseEventValidationError");
    expect(error?.event).toBe("discovery");
    expect(error?.issues[0]?.path).toEqual(["data", "find"]);
    expect(error?.message).toContain('sse event "discovery" failed validation and was dropped');
  });

  it("drops undeclared event names, including names inherited from Object.prototype", async () => {
    const invalid: SseEventValidationError[] = [],
      response = typedSseResponse(
        events,
        source([
          { data: {}, event: "mystery" },
          { data: 1, event: "toString" },
        ]),
        (error) => {
          invalid.push(error);
        },
      );
    await expect(readAll(response)).resolves.toBe("");
    expect(invalid).toHaveLength(2);
    expect(invalid[0]?.event).toBe("mystery");
    expect(invalid[0]?.issues).toEqual([
      {
        code: "undeclared_event",
        message: '"mystery" is not a declared event',
        params: { event: "mystery" },
        path: ["event"],
      },
    ]);
    expect(invalid[1]?.issues[0]?.code).toBe("undeclared_event");
  });

  it("drops non-object items and non-string event names and keeps streaming", async () => {
    const invalid: SseEventValidationError[] = [],
      response = typedSseResponse(
        events,
        source(["text", null, { data: 1 }, { data: 1, event: 7 }, { data: 2, event: "tick" }]),
        (error) => {
          invalid.push(error);
        },
      );
    await expect(readAll(response)).resolves.toBe("event: tick\ndata: 2\n\n");
    expect(invalid.map((error) => error.issues[0]?.code)).toEqual([
      "not_an_event",
      "not_an_event",
      "invalid_event_name",
      "invalid_event_name",
    ]);
    expect(invalid.every((error) => error.event === null)).toBe(true);
    expect(invalid[0]?.message).toContain("an sse event failed validation and was dropped");
  });

  it("drops events whose id or retry has the wrong type", async () => {
    const invalid: SseEventValidationError[] = [],
      response = typedSseResponse(
        events,
        source([
          { data: 1, event: "tick", id: 5 },
          { data: 1, event: "tick", retry: "250" },
          { data: 1, event: "tick" },
        ]),
        (error) => {
          invalid.push(error);
        },
      );
    await expect(readAll(response)).resolves.toBe("event: tick\ndata: 1\n\n");
    expect(invalid.map((error) => error.issues[0]?.code)).toEqual(["invalid_id", "invalid_retry"]);
    expect(invalid.map((error) => error.event)).toEqual(["tick", "tick"]);
  });

  it("serializes an absent optional payload as null", async () => {
    const response = typedSseResponse(
      { ping: v.optional(v.string()) },
      source([{ event: "ping" }]),
      () => {},
    );
    await expect(readAll(response)).resolves.toBe("event: ping\ndata: null\n\n");
  });
});

describe("typedSseResponse without a listener", () => {
  it("drops invalid events", async () => {
    const response = typedSseResponse(
      { tick: v.number() },
      source([
        null,
        { data: 1, event: 42 },
        { data: 1, event: "mystery" },
        { data: "x", event: "tick" },
        { data: 2, event: "tick" },
      ]),
    );
    await expect(readAll(response)).resolves.toBe("event: tick\ndata: 2\n\n");
  });
});

describe("typedSseResponse stream failure", () => {
  it("reports the failure under the error event name", async () => {
    const errors: SseEventValidationError[] = [];
    const response = typedSseResponse({ tick: v.number() }, failingTickSource(), {
      errorSchema: v.object({ code: v.literal("stream_error"), message: v.string() }),
      onInvalidEvent: (error) => errors.push(error),
    });
    await expect(readAll(response)).resolves.toContain("event: error\n");
    expect(errors.map((error) => error.event)).toEqual(["error"]);
  });
});

describe("typedSseResponse invalid error schema", () => {
  it("reports the failure under the error event name when the schema rejects it", async () => {
    const errors: SseEventValidationError[] = [];
    const response = typedSseResponse({ tick: v.number() }, failingTickSource(), {
      errorSchema: v.object({ code: v.literal("other"), message: v.string() }),
      onInvalidEvent: (error) => errors.push(error),
    });
    await expect(readAll(response)).resolves.toBe("event: tick\ndata: 1\n\n");
    expect(errors.map((error) => error.event)).toEqual(["error"]);
    expect(errors[0]?.issues[0]).toEqual({
      code: "stream_error",
      message: "the event stream failed: source broke",
      params: { cause: "source broke" },
      path: [],
    });
    expect(errors[0]?.issues[1]?.path).toEqual(["data", "code"]);
    expect(errors[0]?.cause).toBeInstanceOf(Error);
  });
});
