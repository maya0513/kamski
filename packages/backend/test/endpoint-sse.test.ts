import { describe, expect, it } from "vite-plus/test";
import { isEndpoint } from "../src/endpoints/endpoint.ts";
import { defineEndpoint, raw, sse, v } from "../src/index.ts";
import { isSseOutput } from "../src/internal.ts";
import { makeSchema } from "../src/validation/schema.ts";

const discovery = v.object({ find: v.string() }),
  tick = v.string(),
  events = { discovery, tick };

async function* iterate<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

function noEvents(): AsyncIterable<never> {
  return iterate<never>([]);
}

describe("sse output", () => {
  it("marks an event map as an sse output declaration", () => {
    const declared = sse(events);
    expect(isSseOutput(declared)).toBe(true);
    expect(declared.contentType).toBe("text/event-stream");
    expect(declared.events).toStrictEqual(events);
    expect(isSseOutput(v.string())).toBe(false);
    expect(isSseOutput(raw("text/event-stream"))).toBe(false);
    expect(isSseOutput(null)).toBe(false);
    expect(isSseOutput(undefined)).toBe(false);
  });

  it("lets an endpoint declare an sse output and records it", () => {
    const declared = sse(events),
      ep = defineEndpoint(
        { auth: "public", method: "GET", output: declared, path: "/events" },
        async function* ep() {
          yield { data: { find: "a tooth" }, event: "discovery" };
          yield { data: "tock", event: "tick" };
        },
      );
    expect(isEndpoint(ep)).toBe(true);
    expect(ep.output).toBe(declared);
  });

  it("rejects sse outputs on non-GET endpoints", () => {
    expect(() =>
      defineEndpoint(
        { auth: "public", method: "POST", output: sse(events), path: "/events" },
        noEvents,
      ),
    ).toThrow("must use GET");
  });

  it("rejects an sse declaration with no events", () => {
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output: sse({}), path: "/events" }, noEvents),
    ).toThrow("no events");
  });

  it("rejects an sse event that is not a schema", () => {
    expect(() =>
      defineEndpoint(
        { auth: "public", method: "GET", output: sse({ bogus: {} as never }), path: "/events" },
        noEvents,
      ),
    ).toThrow('sse event "bogus" that is not a schema');
  });

  it("rejects an sse event schema that carries no description", () => {
    const bare = makeSchema((value) => ({ ok: true, value }));
    expect(() =>
      defineEndpoint(
        { auth: "public", method: "GET", output: sse({ tick: bare }), path: "/events" },
        noEvents,
      ),
    ).toThrow('endpoint GET /events declares its sse event "tick" schema without a description');
    const described = makeSchema((value) => ({ ok: true, value }), { kind: "string" });
    expect(() =>
      defineEndpoint(
        { auth: "public", method: "GET", output: sse({ tick: described }), path: "/events" },
        noEvents,
      ),
    ).not.toThrow();
  });

  it("rejects coerce and file schemas in sse events", () => {
    const coerced = sse({ tick: v.coerce.number() }),
      filed = sse({ tick: v.file() });
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output: coerced, path: "/events" }, noEvents),
    ).toThrow("v.coerce in output");
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output: filed, path: "/events" }, noEvents),
    ).toThrow("v.file in events");
  });
});
