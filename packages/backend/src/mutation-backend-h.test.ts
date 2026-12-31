import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { formatSseEvent, isSseEventValidationError, typedSseResponse } from "./index.ts";
import { createSseEventValidationError } from "./sse.ts";

import { assertWebhookDeclaration } from "./endpoints/webhook-declaration.ts";
import { wireSocket, type SocketTransport } from "./socket.ts";
import { assertDiscoveredEndpoint, assertNoDuplicateRoutes } from "./routing/route-table.ts";

const receive = v.object({ n: v.number() });
const send = v.object({ n: v.number() });
const tick = async (): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });

interface FakeTransport extends SocketTransport {
  closes: [number, string][];
  emitClose(): void;
  emitMessage(text: string): void;
  sent: string[];
}

function fakeTransport(): FakeTransport {
  let messageListener: ((text: string) => void) | undefined;
  let closeListener: (() => void) | undefined;
  const transport: FakeTransport = {
    closes: [],
    sent: [],
    close(code = 1000, reason = ""): void {
      transport.closes.push([code, reason]);
    },
    emitClose(): void {
      closeListener?.();
    },
    emitMessage(text: string): void {
      messageListener?.(text);
    },
    onClose(listener): void {
      closeListener = listener;
    },
    onMessage(listener): void {
      messageListener = listener;
    },
    send(text: string): void {
      transport.sent.push(text);
    },
  };
  return transport;
}

async function* source(): AsyncGenerator {
  yield { data: {}, event: 123 };
  yield { data: { n: 1 }, event: "tick", id: "a\nb" };
  yield { data: { n: 1 }, event: "tick", retry: -1 };
}

async function* failing(): AsyncGenerator {
  yield { data: { n: 1 }, event: "tick" };
  throw new Error("stream broke");
}

describe("wireSocket", () => {
  it("fails once and stops after close", async () => {
    const transport = fakeTransport();
    const errors: unknown[] = [];
    let captured: { close(): void; send(message: unknown): void } | undefined;
    wireSocket({
      handler: (sock) => {
        captured = sock as never;
        throw new Error("handler broke");
      },
      onError: (error) => errors.push(error),
      receive,
      send,
      transport,
    });
    captured?.close();
    captured?.send({ n: "no" });
    await tick();
    expect(errors.map((error) => (error as Error).message)).toEqual(["handler broke"]);
    expect(transport.closes).toEqual([[1011, "internal error"]]);
  });

  it("stops sending after a bad message", () => {
    for (const text of ["not json", JSON.stringify({ n: "no" })]) {
      const transport = fakeTransport();
      let captured: { send(message: unknown): void } | undefined;
      wireSocket({
        handler: (sock) => {
          captured = sock as never;
          sock.onMessage(() => undefined);
        },
        onError: () => undefined,
        receive,
        send,
        transport,
      });
      transport.emitMessage(text);
      captured?.send({ n: 1 });
      expect(transport.sent).toEqual([]);
      expect(transport.closes).toHaveLength(1);
    }
  });

  it("ignores messages after close", () => {
    const transport = fakeTransport();
    const received: unknown[] = [];
    let captured: { close(): void } | undefined;
    wireSocket({
      handler: (sock) => {
        captured = sock as never;
        sock.onMessage((message) => {
          received.push(message);
        });
      },
      onError: () => undefined,
      receive,
      send,
      transport,
    });
    captured?.close();
    transport.emitMessage(JSON.stringify({ n: 1 }));
    transport.emitMessage("not json");
    expect(received).toEqual([]);
    expect(transport.closes).toEqual([[1000, ""]]);
  });

  it("accepts a handler task that resolves without a value", async () => {
    const transport = fakeTransport();
    const errors: unknown[] = [];
    wireSocket({
      handler: async () => undefined,
      onError: (error) => errors.push(error),
      receive,
      send,
      transport,
    });
    await tick();
    expect(errors).toEqual([]);
    expect(transport.closes).toEqual([]);
  });
});

describe("sse", () => {
  it("exposes validation error fields and checks its brand", () => {
    const error = createSseEventValidationError("tick", []);
    expect(Object.keys(error).toSorted()).toEqual(["event", "issues", "kind"]);
    expect(error).not.toHaveProperty("cause");
    const cause = new Error("root cause");
    expect(createSseEventValidationError("tick", [], cause).cause).toBe(cause);
    expect(isSseEventValidationError(error)).toBe(true);
    expect(isSseEventValidationError({ issues: [], kind: "sse-event-validation" })).toBe(false);
    expect(
      isSseEventValidationError({
        [Symbol.for("kamski.sseEventValidationError")]: true,
        issues: [],
      }),
    ).toBe(false);
    expect(Reflect.get(error, Symbol.for("kamski.sseEventValidationError"))).toBe(true);
  });

  it("names invalid event and id values", () => {
    expect(() => formatSseEvent({ data: "x", event: 123 } as never)).toThrow(
      "sse event must not contain CR, LF, or NUL",
    );
    expect(() => formatSseEvent({ data: "x", id: "a\nb" })).toThrow(
      "sse id must not contain CR, LF, or NUL",
    );
  });

  it("reports invalid events with their issues", async () => {
    const errors: { issues: unknown[] }[] = [];
    const response = typedSseResponse({ tick: receive }, source(), {
      onInvalidEvent: (error) => errors.push(error),
    });
    await response.text();
    expect(errors.map((error) => error.issues)).toEqual([
      [
        {
          code: "invalid_event_name",
          message: "event must be a valid event name",
          params: { field: "event" },
          path: ["event"],
        },
      ],
      [
        {
          code: "invalid_id",
          message: "id must be a valid event id",
          params: { field: "id" },
          path: ["id"],
        },
      ],
      [
        {
          code: "invalid_retry",
          message: "retry must be a non-negative integer",
          params: { field: "retry" },
          path: ["retry"],
        },
      ],
    ]);
  });

  it("reports a stream failure with and without an error schema", async () => {
    const bare: { event: string | null; issues: unknown[] }[] = [];
    await typedSseResponse({ tick: receive }, failing(), {
      onInvalidEvent: (error) => bare.push(error),
    }).text();
    expect(bare.map((error) => error.event)).toEqual(["error"]);
    expect(bare.map((error) => error.issues)).toEqual([
      [
        {
          code: "stream_error",
          message: "the event stream failed: stream broke",
          params: { cause: "stream broke" },
          path: [],
        },
      ],
    ]);
    const described: { issues: unknown[] }[] = [];
    const text = await typedSseResponse({ tick: receive }, failing(), {
      errorSchema: v.object({
        code: v.literal("stream_error"),
        message: v.string(),
      }),
      onInvalidEvent: (error) => described.push(error),
    }).text();
    expect(described.map((error) => error.issues)).toEqual([
      [
        {
          code: "stream_error",
          message: "the event stream failed: stream broke",
          params: { cause: "stream broke" },
          path: [],
        },
      ],
    ]);
    expect(text).toContain("event: error");
    const invalid: { issues: { path: unknown[] }[] }[] = [];
    await typedSseResponse({ tick: receive }, failing(), {
      errorSchema: v.object({ code: v.literal("other"), message: v.string() }),
      onInvalidEvent: (error) => invalid.push(error),
    }).text();
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.issues[0]).toEqual({
      code: "stream_error",
      message: "the event stream failed: stream broke",
      params: { cause: "stream broke" },
      path: [],
    });
    expect(invalid[0]?.issues[1]?.path).toEqual(["data", "code"]);
  });
});

describe("webhook and route declarations", () => {
  it("rejects transport-owned signature headers", () => {
    for (const signatureHeader of ["keep-alive", "te", "trailer"]) {
      expect(() =>
        assertWebhookDeclaration(
          {
            contentType: "application/json",
            signatureHeader,
            verify: async () => true,
          },
          "endpoint POST /hook",
        ),
      ).toThrow(`declares webhook.signatureHeader "${signatureHeader}"`);
    }
    expect(
      assertWebhookDeclaration(
        {
          contentType: " Application/JSON ",
          signatureHeader: "X-Sig",
          verify: async () => true,
        },
        "endpoint POST /hook",
      ),
    ).toMatchObject({ contentType: "application/json", signatureHeader: "x-sig" });
    expect(() =>
      assertWebhookDeclaration(
        {
          contentType: "xapplication/vnd.example+json",
          signatureHeader: "x-sig",
          verify: async () => true,
        },
        "endpoint POST /hook",
      ),
    ).toThrow("declare one supported media type essence");
  });

  it("names discovered endpoint params in full", () => {
    const endpoint = {
      access: { kind: "public" },
      input: { params: v.string() },
      method: "GET",
      path: "/x/[a]/[b]",
      segments: [
        { kind: "static", value: "x" },
        { kind: "param", name: "a" },
        { kind: "param", name: "b" },
      ],
    };
    expect(() => {
      assertDiscoveredEndpoint({ endpoint: endpoint as never, file: "x.ts" });
    }).toThrow(
      "endpoint GET /x/[a]/[b] (x.ts) must declare input.params as an object schema naming its path parameters: a, b",
    );
    const missing = {
      access: { kind: "public" },
      input: { params: v.object({ a: v.string() }) },
      method: "GET",
      path: "/x/[a]/[b]/[c]",
      segments: [
        { kind: "static", value: "x" },
        { kind: "param", name: "a" },
        { kind: "param", name: "b" },
        { kind: "param", name: "c" },
      ],
    };
    expect(() => {
      assertDiscoveredEndpoint({ endpoint: missing as never, file: "x.ts" });
    }).toThrow(
      "endpoint GET /x/[a]/[b]/[c] (x.ts) does not declare its path parameters in input.params: b, c",
    );
    expect(() => {
      assertNoDuplicateRoutes([
        {
          method: "GET",
          path: "/a/[id]",
          segments: [
            { kind: "static", value: "a" },
            { kind: "param", name: "id" },
          ],
        },
        {
          method: "GET",
          path: "/aparam",
          segments: [{ kind: "static", value: "aparam" }],
        },
      ] as never);
    }).not.toThrow();
  });
});
