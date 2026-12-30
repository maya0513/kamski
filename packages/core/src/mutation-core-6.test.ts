import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryEndpointIdempotencyStore } from "./endpoint-idempotency-store.ts";
import { requestSnapshot } from "./hooks.ts";
import { assertJobDedupeStore, createMemoryJobDedupeStore } from "./job-dedupe.ts";
import { assertPayloadSchema, isJobPayloadError, validateJobPayload } from "./job-payload.ts";
import { composeHooks, createMemoryMetrics, defineObservability } from "./observability.ts";
import { recordOrder } from "./order-log.ts";
import { isRawOutput, multipart, raw, socket, sse } from "./outputs.ts";
import { applyQueuedSetCookies, withMutatedHeaders } from "./queued-cookies.ts";
import { mutable } from "./record.ts";
import { normalizeRelativePath } from "./relative-path.ts";
import { matchSegments, queryRecord, requestUrlParts } from "./routing/match.ts";
import { isSafeReturnPath, parsePath, safeReturnPath, withReturnPath } from "./routing/path.ts";
import { assertResolvedStoreScope } from "./store-scope.ts";

describe("memory stores", () => {
  it("evicts the earliest-expiring record and accepts a single-entry cap", async () => {
    const endpoint = createMemoryEndpointIdempotencyStore({ maxEntries: 2 });
    await endpoint.claim("late", { expiresAt: 200, fingerprint: "f", id: "1" }, 0);
    await endpoint.claim("early", { expiresAt: 100, fingerprint: "f", id: "2" }, 0);
    await endpoint.claim("next", { expiresAt: 300, fingerprint: "f", id: "3" }, 0);
    expect(await endpoint.peek("early", 0)).toBeNull();
    expect((await endpoint.peek("late", 0))?.id).toBe("1");
    const single = createMemoryJobDedupeStore({ maxEntries: 1 });
    expect(await single.claim("only", { expiresAt: 100, fingerprint: "f", id: "1" }, 0)).toEqual({
      kind: "claimed",
    });
    const endpointSingle = createMemoryEndpointIdempotencyStore({ maxEntries: 1 });
    expect(
      await endpointSingle.claim("only", { expiresAt: 100, fingerprint: "f", id: "1" }, 0),
    ).toEqual({ kind: "claimed" });
  });

  it("evicts the earliest-expiring dedupe record and reclaims at expiry", async () => {
    const store = createMemoryJobDedupeStore({ maxEntries: 2 });
    await store.claim("late", { expiresAt: 200, fingerprint: "f", id: "1" }, 0);
    await store.claim("early", { expiresAt: 100, fingerprint: "f", id: "2" }, 0);
    await store.claim("next", { expiresAt: 300, fingerprint: "f", id: "3" }, 0);
    expect(await store.peek("early", 0)).toBeNull();
    expect((await store.peek("late", 0))?.id).toBe("1");
    expect(await store.claim("late", { expiresAt: 400, fingerprint: "g", id: "4" }, 200)).toEqual({
      kind: "claimed",
    });
  });

  it("rejects a callable dedupe store even when it carries the methods", () => {
    const callable = Object.assign(() => undefined, {
      claim: async () => ({ kind: "claimed" }),
      complete: async () => undefined,
      peek: async () => null,
      release: async () => undefined,
      scope: "process",
    });
    expect(() => assertJobDedupeStore(callable)).toThrow("dedupeStore");
  });
});

describe("observability", () => {
  it("keeps metric label sets apart and copies them", () => {
    const metrics = createMemoryMetrics();
    const labels = { a: "1", b: "2" };
    metrics.increment("hits", labels);
    metrics.increment("hits", { a: "1b=2" });
    labels.a = "changed";
    const snapshot = metrics.snapshot();
    expect(snapshot.counters).toHaveLength(2);
    expect(snapshot.counters.map((sample) => sample.labels)).toContainEqual({ a: "1", b: "2" });
    const [first] = snapshot.counters;
    if (first !== undefined) {
      first.labels.a = "mutated";
    }
    expect(metrics.snapshot().counters.map((sample) => sample.labels)).toContainEqual({
      a: "1",
      b: "2",
    });
    metrics.observe("latency", 5, { route: "/x" });
    expect(metrics.snapshot().observations).toEqual([
      { labels: { route: "/x" }, name: "latency", value: 5 },
    ]);
  });

  it("starts one span per request, ends it on response, and forgets it", () => {
    const started: { attributes: unknown; name: string }[] = [];
    const ended: unknown[] = [];
    const tracer = {
      startSpan(name: string, attributes?: unknown) {
        started.push({ attributes, name });
        return {
          end(endAttributes?: unknown) {
            ended.push(endAttributes);
          },
        };
      },
    };
    const hooks = defineObservability({ tracer });
    const snapshot = requestSnapshot(new Request("https://example.com/items?x=1"));
    hooks.onRequest?.(snapshot, undefined);
    expect(started).toHaveLength(1);
    const response = {
      durationMs: 12,
      headers: new Headers(),
      requestId: snapshot.requestId,
      status: 200,
    };
    hooks.onResponse?.(response, snapshot, undefined);
    expect(started).toEqual([
      {
        attributes: {
          method: "GET",
          path: "/items",
          requestId: snapshot.requestId,
          route: "unmatched",
          transport: "fetch",
        },
        name: "http.request",
      },
    ]);
    expect(ended).toEqual([
      { durationMs: 12, route: "unmatched", status: 200, transport: "fetch" },
    ]);
    hooks.onResponse?.(response, snapshot, undefined);
    expect(started).toHaveLength(2);
    expect(ended).toHaveLength(2);
  });

  it("creates the span on response when no request hook ran and keeps the error name", () => {
    const started: { attributes: unknown; name: string }[] = [];
    const ended: unknown[] = [];
    const observed: unknown[] = [];
    const hooks = defineObservability({
      metrics: {
        increment: () => undefined,
        observe: (name, value, labels) => {
          observed.push({ labels, name, value });
        },
      },
      tracer: {
        startSpan(name: string, attributes?: unknown) {
          started.push({ attributes, name });
          return {
            end(endAttributes?: unknown) {
              ended.push(endAttributes);
            },
          };
        },
      },
    });
    const snapshot = requestSnapshot(new Request("https://example.com/fail"));
    hooks.onError?.(new TypeError("boom"), snapshot, undefined);
    hooks.onResponse?.(
      { durationMs: 3, headers: new Headers(), requestId: snapshot.requestId, status: 500 },
      snapshot,
      undefined,
    );
    expect(started).toEqual([
      {
        attributes: {
          method: "GET",
          path: "/fail",
          requestId: snapshot.requestId,
          route: "unmatched",
          transport: "fetch",
        },
        name: "http.request",
      },
    ]);
    expect(ended).toEqual([
      {
        durationMs: 3,
        errorName: "TypeError",
        route: "unmatched",
        status: 500,
        transport: "fetch",
      },
    ]);
    expect(observed).toEqual([
      {
        labels: { method: "GET", route: "unmatched", status: "500", transport: "fetch" },
        name: "http_request_duration_ms",
        value: 3,
      },
    ]);
  });

  it("contains rejected async composed hook results", async () => {
    const seen: unknown[] = [];
    const listener = (reason: unknown): void => {
      seen.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const snapshot = requestSnapshot(new Request("https://example.com/"));
      const declared = {
        onRequest: async (): Promise<void> => {
          throw new Error("async composed hook failed");
        },
      };
      composeHooks(declared).onRequest?.(snapshot, undefined);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});

describe("outputs and queued cookies", () => {
  it("validates media types, schemas, and the shared brand symbol", () => {
    expect(isRawOutput({ [Symbol.for("kamski.output")]: "raw" })).toBe(true);
    expect(() => raw("x text/plain")).toThrow("media type");
    expect(() => raw("text/plain x")).toThrow("media type");
    expect(raw("text/plain ; charset=utf-8").contentType).toBe("text/plain ; charset=utf-8");
    expect(raw(" text/plain ").contentType).toBe(" text/plain ");
    expect(() => raw(["Text/Plain", "text/plain"])).toThrow("repeat the media type: text/plain");
    expect(() => raw([" text/plain ; charset=utf-8", "text/plain"])).toThrow("repeat");
    expect(() => multipart({} as never)).toThrow("schema");
    expect(() => sse("events" as never)).toThrow("events");
    const callableSchema = Object.assign(() => undefined, { run: () => ({ ok: true }) });
    const schema = { run: () => ({ ok: true, value: null }) };
    expect(() => socket({ receive: callableSchema, send: schema } as never)).toThrow("socket");
    expect(() => socket({ receive: {}, send: schema } as never)).toThrow("socket");
  });

  it("preserves plain headers when rebuilding a response and returns it untouched otherwise", () => {
    const headers = new Headers({ "x-a": "1" });
    headers.append("set-cookie", "a=1; Path=/");
    const response = new Response("ok", { headers });
    vi.spyOn(response.headers, "append").mockImplementationOnce(() => {
      throw new TypeError("immutable");
    });
    const mutated = withMutatedHeaders(response, (next) => {
      next.append("set-cookie", "b=2; Path=/");
    });
    expect(mutated.headers.get("x-a")).toBe("1");
    expect(mutated.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    const plain = new Response("ok");
    expect(applyQueuedSetCookies(new Request("https://example.com/"), plain)).toBe(plain);
    const guarded = new Response("ok");
    vi.spyOn(guarded.headers, "append").mockImplementation(() => {
      throw new TypeError("immutable");
    });
    expect(applyQueuedSetCookies(new Request("https://example.com/"), guarded)).toBe(guarded);
  });
});

describe("paths, records, and scopes", () => {
  it("parses query records with and without the question mark", () => {
    expect(queryRecord("a=1")).toEqual({ a: "1" });
    expect(queryRecord("?a=1")).toEqual({ a: "1" });
    expect(queryRecord("a=1?")).toEqual({ a: "1?" });
    const record = queryRecord("?a=1");
    record.a = "changed";
    expect(record.a).toBe("changed");
    expect(Reflect.deleteProperty(record, "a")).toBe(true);
  });

  it("keeps the fast url path for authorities with a query", () => {
    expect(requestUrlParts("https://a/../b?x=1")).toEqual({ pathname: "/../b", search: "?x=1" });
    expect(matchSegments(parsePath("/blog/[slug]"), ["blog", "a\u001Fb"])).toBeNull();
    expect(isSafeReturnPath("/a\u001Fb")).toBe(false);
  });

  it("rejects malformed param segments and names", () => {
    expect(() => parsePath("/x[slug]")).toThrow("malformed");
    expect(() => parsePath("/[slug]x")).toThrow("malformed");
    expect(() => parsePath("/[...slug]x")).toThrow("malformed");
    expect(() => parsePath("/x[...slug]")).toThrow("malformed");
    expect(() => parsePath("/[slug-name]")).toThrow("path param");
  });

  it("names invalid return path arguments and avoids self-references", () => {
    expect(() => safeReturnPath("/next", 42 as never)).toThrow(
      "return path fallback must be a same-origin path string",
    );
    expect(() => withReturnPath(42 as never, "/next")).toThrow(
      "path must be a same-origin path string",
    );
    expect(withReturnPath("/next", "/next")).toBe("/next");
    expect(withReturnPath("/?x", "/?x")).toBe("/?x");
    expect(normalizeRelativePath("dir", "a/node_modules", { reservedFirstSegment: true })).toBe(
      "a/node_modules",
    );
    expect(() => normalizeRelativePath("dir", "")).toThrow(new Error("dir must not be empty"));
  });

  it("marks mutable values idempotently and compacts the order log at the boundary", () => {
    const state = { count: 1 };
    expect(mutable(mutable(state))).toBe(state);
    expect(Object.getOwnPropertyDescriptor(state, Symbol.for("kamski.mutable"))?.configurable).toBe(
      true,
    );
    expect(Reflect.deleteProperty(state, Symbol.for("kamski.mutable"))).toBe(true);
    const log = {
      head: 1024,
      keys: Array.from({ length: 2048 }, (_value, index) => `k${index}`),
      seqs: Array.from({ length: 2048 }, (_value, index) => index),
    };
    recordOrder(log, new Map(), { key: "next", order: 2048 });
    expect(log.head).toBe(0);
    expect(log.keys).toHaveLength(1025);
    expect(log.keys[0]).toBe("k1024");
    expect(() => {
      assertResolvedStoreScope("store", "shared", { scope: "bogus" });
    }).toThrow("declares scope undefined");
    expect(() => {
      assertResolvedStoreScope("store", "shared", {});
    }).toThrow("declares scope undefined");
  });
});

describe("job payloads", () => {
  it("recognizes the shared brand and validates schema arguments", () => {
    const error = new Error("x");
    Object.defineProperty(error, Symbol.for("kamski.jobPayloadError"), { value: true });
    expect(isJobPayloadError(error)).toBe(true);
    expect(() => assertPayloadSchema("job", null)).toThrow("payload schema");
    const throwing = {
      run: () => {
        throw new Error("schema exploded");
      },
    };
    expect(() => validateJobPayload("job", throwing as never, null)).toThrow("schema exploded");
  });
});
