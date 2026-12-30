import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { defineEndpoint } from "@kamski-js/backend";
import { sse } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import {
  createApiClient,
  isApiEventParseError,
  type ApiCallEvents,
  type ApiCallStreamError,
  type ApiCallOutput,
  type ApiClient,
  type ApiEventSource,
  type ApiRouteData,
} from "./client/api-client.ts";
import { makeClient as makeLooseClient, type LooseClient } from "./api-client.test-helpers.ts";

type Listener = (event: MessageEvent<string>) => void;

interface FakeEventSourceInstance extends ApiEventSource {
  closed: boolean;
  emit(type: string, data: string): void;
  fail(): void;
  listenerCount(type: string): number;
  url: string;
}

const fakeEventSources: FakeEventSourceInstance[] = [];

function createFakeEventSource(url: string): FakeEventSourceInstance {
  const listeners = new Map<string, Listener[]>();
  const source: FakeEventSourceInstance = {
    closed: false,
    url,
    addEventListener(type: string, listener: Listener): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
    removeEventListener(type: string, listener: Listener): void {
      const existing = listeners.get(type) ?? [];
      listeners.set(
        type,
        existing.filter((candidate) => candidate !== listener),
      );
    },
    close(): void {
      source.closed = true;
    },
    emit(type: string, data: string): void {
      for (const listener of listeners.get(type) ?? []) {
        listener(new MessageEvent(type, { data }));
      }
    },
    fail(): void {
      for (const listener of listeners.get("error") ?? []) {
        listener(new MessageEvent("error"));
      }
    },
    listenerCount(type: string): number {
      return listeners.get(type)?.length ?? 0;
    },
  };
  fakeEventSources.push(source);
  return source;
}

function FakeEventSource(url: string): FakeEventSourceInstance {
  return createFakeEventSource(url);
}

const routes: ApiRouteData[] = [
  { key: "GET /api/events", method: "GET", path: "/api/events", sse: true },
  { key: "GET /api/dig/[sector]", method: "GET", path: "/api/dig/[sector]", sse: true },
  { key: "GET /api/health", method: "GET", path: "/api/health" },
];

function makeClient(options?: { baseUrl?: string }): LooseClient {
  fakeEventSources.length = 0;
  return makeLooseClient(routes, {
    ...options,
    eventSource: (url) => createFakeEventSource(url),
  });
}

describe("createApiClient subscribe", () => {
  it("opens a source at the route path and delivers parsed events per name", () => {
    const client = makeClient(),
      discoveries: unknown[] = [],
      ticks: unknown[] = [];
    client.subscribe("GET /api/events", {
      discovery: (data: unknown) => {
        discoveries.push(data);
      },
      tick: (data: unknown) => {
        ticks.push(data);
      },
    });
    const [source] = fakeEventSources;
    expect(source?.url).toBe("/api/events");
    source?.emit("discovery", JSON.stringify({ find: "a tooth" }));
    source?.emit("tick", "3");
    source?.emit("unhandled", JSON.stringify({ x: 1 }));
    expect(discoveries).toEqual([{ find: "a tooth" }]);
    expect(ticks).toEqual([3]);
  });

  it("builds the source URL from baseUrl, params and query", () => {
    const client = makeClient({ baseUrl: "http://api.example" });
    client.subscribe(
      "GET /api/dig/[sector]",
      { discovery: () => undefined },
      { params: { sector: "Sector 7" }, query: { live: 1 } },
    );
    expect(fakeEventSources[0]?.url).toBe("http://api.example/api/dig/Sector%207?live=1");
  });

  it("routes unparseable data to onError and keeps delivering later events", () => {
    const client = makeClient(),
      received: unknown[] = [],
      errors: unknown[] = [];
    client.subscribe("GET /api/events", {
      discovery: (data: unknown) => {
        received.push(data);
      },
      onError: (error: unknown) => {
        errors.push(error);
      },
    });
    const [source] = fakeEventSources;
    source?.emit("discovery", "not json");
    source?.emit("discovery", JSON.stringify({ find: "a claw" }));
    expect(errors).toHaveLength(1);
    expect(isApiEventParseError(errors[0])).toBe(true);
    const parseError = errors[0] as { cause: unknown; data: string; event: string };
    expect(parseError.event).toBe("discovery");
    expect(parseError.data).toBe("not json");
    expect(parseError.cause).toBeInstanceOf(SyntaxError);
    expect(received).toEqual([{ find: "a claw" }]);
  });

  it("drops unparseable data silently when no onError handler is registered", () => {
    const client = makeClient(),
      received: unknown[] = [];
    client.subscribe("GET /api/events", {
      discovery: (data: unknown) => {
        received.push(data);
      },
    });
    const [source] = fakeEventSources;
    source?.emit("discovery", "not json");
    source?.fail();
    source?.emit("discovery", JSON.stringify({ find: "a claw" }));
    expect(received).toEqual([{ find: "a claw" }]);
  });

  it("routes source errors to onError", () => {
    const client = makeClient(),
      errors: unknown[] = [];
    client.subscribe("GET /api/events", {
      onError: (error: unknown) => {
        errors.push(error);
      },
    });
    fakeEventSources[0]?.fail();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MessageEvent);
  });

  it("skips handler entries that are not functions", () => {
    const client = makeClient(),
      received: unknown[] = [];
    client.subscribe("GET /api/events", {
      discovery: undefined,
      tick: (data: unknown) => {
        received.push(data);
      },
    });
    const [source] = fakeEventSources;
    expect(source?.listenerCount("discovery")).toBe(0);
    source?.emit("tick", "1");
    expect(received).toEqual([1]);
  });

  it("close removes every listener and closes the source", () => {
    const client = makeClient(),
      received: unknown[] = [];
    const subscription = client.subscribe("GET /api/events", {
      discovery: (data: unknown) => {
        received.push(data);
      },
    });
    const [source] = fakeEventSources;
    subscription.close();
    expect(source?.closed).toBe(true);
    expect(source?.listenerCount("discovery")).toBe(0);
    expect(source?.listenerCount("error")).toBe(0);
    source?.emit("discovery", JSON.stringify({ find: "late" }));
    expect(received).toEqual([]);
  });

  it("rejects unknown keys and non-SSE endpoints, and request refuses SSE endpoints", async () => {
    const client = makeClient();
    expect(() => client.subscribe("GET /api/nope", {})).toThrow(
      'unknown endpoint key "GET /api/nope": declared endpoint keys are',
    );
    expect(() => client.subscribe("GET /api/health", {})).toThrow(
      "endpoint GET /api/health is not a server-sent events endpoint: use request() instead",
    );
    await expect(client.request("GET /api/events")).rejects.toThrow(
      "endpoint GET /api/events is a server-sent events endpoint: use subscribe() instead of request()",
    );
  });

  it("uses the global EventSource when no factory is given", () => {
    fakeEventSources.length = 0;
    vi.stubGlobal("EventSource", FakeEventSource);
    try {
      const client: unknown = createApiClient(routes);
      (client as LooseClient).subscribe("GET /api/events", { discovery: () => undefined });
      expect(fakeEventSources[0]?.url).toBe("/api/events");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const discoverySchema = v.object({ find: v.string() });
const streamErrorSchema = v.object({ code: v.literal("stream_error"), message: v.string() });

const eventsEndpoint = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: sse({ discovery: discoverySchema }, { error: streamErrorSchema }),
    path: "/api/events",
  },
  async function* stream() {
    await Promise.resolve();
    yield { data: { find: "a tooth" }, event: "discovery" };
  },
);

interface EventsMap {
  "GET /api/events": typeof eventsEndpoint;
}

describe("api client sse types", () => {
  it("derives the event payload types from the declaration", () => {
    expectTypeOf<ApiCallEvents<EventsMap["GET /api/events"]>>().toExtend<{
      discovery: { find: string };
    }>();
    expectTypeOf<{ discovery: { find: string } }>().toExtend<
      ApiCallEvents<EventsMap["GET /api/events"]>
    >();
    expectTypeOf<ApiCallOutput<EventsMap["GET /api/events"]>>().toEqualTypeOf<never>();
    expectTypeOf<ApiCallStreamError<EventsMap["GET /api/events"]>>().toExtend<{
      code: string;
      message: string;
    }>();
  });

  it("types subscribe handlers per event name", () => {
    const client: ApiClient<EventsMap> = createApiClient<EventsMap>(
      [{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true }],
      { eventSource: (url) => createFakeEventSource(url) },
    );
    client.subscribe("GET /api/events", {
      discovery: (data) => {
        expectTypeOf(data).toExtend<{ find: string }>();
        expectTypeOf<{ find: string }>().toExtend<typeof data>();
      },
      onStreamError: (data) => {
        expectTypeOf(data.message).toEqualTypeOf<string>();
      },
    });
  });
});

function lastSource(): FakeEventSourceInstance {
  const source = fakeEventSources.at(-1);
  if (source === undefined) {
    throw new Error("no event source was opened");
  }
  return source;
}

describe("createApiClient subscribe stream errors", () => {
  it("delivers a declared error event to onStreamError and transport failures to onError", () => {
    const client = makeClient();
    const streamErrors: unknown[] = [];
    const errors: unknown[] = [];
    client.subscribe("GET /api/events", {
      discovery: () => undefined,
      onError: (error: unknown) => {
        errors.push(error);
      },
      onStreamError: (data: unknown) => {
        streamErrors.push(data);
      },
    });
    const source = lastSource();
    source.emit("error", JSON.stringify({ code: "stream_error", message: "dropped" }));
    expect(streamErrors).toEqual([{ code: "stream_error", message: "dropped" }]);
    expect(errors).toEqual([]);
    source.fail();
    expect(errors).toHaveLength(1);
    expect(streamErrors).toHaveLength(1);
  });

  it("reports an unparsable error event through onError", () => {
    const client = makeClient();
    const errors: unknown[] = [];
    client.subscribe("GET /api/events", {
      onError: (error: unknown) => {
        errors.push(error);
      },
      onStreamError: () => undefined,
    });
    const source = lastSource();
    source.emit("error", "not json");
    expect(errors).toHaveLength(1);
    expect(isApiEventParseError(errors[0])).toBe(true);
    expect((errors[0] as { event: string }).event).toBe("error");
  });

  it("passes a handler failure to onError as itself, apart from parse failures", () => {
    const client = makeClient();
    const errors: unknown[] = [];
    const boom = new Error("handler boom");
    client.subscribe("GET /api/events", {
      discovery: () => {
        throw boom;
      },
      onError: (error: unknown) => {
        errors.push(error);
      },
      onStreamError: () => {
        throw boom;
      },
    });
    const source = lastSource();
    source.emit("discovery", JSON.stringify({ find: "a tooth" }));
    source.emit("error", JSON.stringify({ code: "stream_error", message: "dropped" }));
    expect(errors).toEqual([boom, boom]);
    expect(errors.every((error) => !isApiEventParseError(error))).toBe(true);
    expect(isApiEventParseError(new Error("plain"))).toBe(false);
    expect(isApiEventParseError("event-parse")).toBe(false);
  });

  it("refuses declared headers on subscribe", () => {
    const client = makeClient();
    expect(() =>
      client.subscribe(
        "GET /api/events",
        { discovery: () => undefined },
        { headers: { "last-event-id": "3" } },
      ),
    ).toThrow("a server-sent events connection cannot send custom headers");
  });
});
