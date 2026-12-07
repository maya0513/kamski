import { describe, expect, it } from "vite-plus/test";
import { createSseStream, formatSseEvent, sseResponse } from "../src/index.ts";

describe("formatSseEvent", () => {
  it("formats a data-only event", () => {
    expect(formatSseEvent({ data: "hello" })).toBe("data: hello\n\n");
  });

  it("splits multi-line data into data lines and orders the fields", () => {
    expect(
      formatSseEvent({ data: "a\nb\r\nc\rd", event: "tick", id: "7", retry: 250 }),
    ).toBe("event: tick\nid: 7\nretry: 250\ndata: a\ndata: b\ndata: c\ndata: d\n\n");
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

  it("refuses to send after close", () => {
    const stream = createSseStream();
    stream.close();
    expect(() => {
      stream.send({ data: "late" });
    }).toThrow("cannot send to a closed SSE stream");
  });
});
