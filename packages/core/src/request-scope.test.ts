import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { notifyAfterError, requestSnapshot } from "./hooks.ts";
import {
  afterBestEffort,
  beginJobScope,
  beginRequestScope,
  drainAfterBestEffort,
  flushAfter,
  formatTraceparent,
  parseTraceparent,
  requestCtx,
  scopedCtx,
  scopeOfRequest,
  scopeOfSnapshot,
} from "./request-scope.ts";
import { resetStoreScopeGuard } from "./store-scope.ts";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN_ID = "00f067aa0ba902b7";

afterEach(async () => {
  resetStoreScopeGuard();
  await drainAfterBestEffort(1000);
  vi.restoreAllMocks();
});

describe("traceparent parsing", () => {
  it("parses a valid header and formats it back", () => {
    expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01`)).toEqual({
      parentSpanId: SPAN_ID,
      sampled: true,
      traceId: TRACE_ID,
    });
    expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-00`)).toMatchObject({ sampled: false });
    expect(parseTraceparent(`01-${TRACE_ID}-${SPAN_ID}-01-extra`)).toMatchObject({
      sampled: true,
    });
    expect(formatTraceparent(TRACE_ID, SPAN_ID, true)).toBe(`00-${TRACE_ID}-${SPAN_ID}-01`);
    expect(formatTraceparent(TRACE_ID, SPAN_ID, false)).toBe(`00-${TRACE_ID}-${SPAN_ID}-00`);
    expect(parseTraceparent(null)).toBeNull();
  });

  it("rejects malformed headers", () => {
    const invalid = [
      "",
      "garbage",
      `ff-${TRACE_ID}-${SPAN_ID}-01`,
      `00-${"0".repeat(32)}-${SPAN_ID}-01`,
      `00-${TRACE_ID}-${"0".repeat(16)}-01`,
      `00-${TRACE_ID}-${SPAN_ID}-01-extra`,
      `00-${TRACE_ID.toUpperCase()}-${SPAN_ID}-01`,
      `00-${TRACE_ID}-${SPAN_ID}`,
      `0-${TRACE_ID}-${SPAN_ID}-01`,
    ];
    for (const value of invalid) {
      expect(parseTraceparent(value)).toBe("invalid");
    }
  });

  it("regenerates an all-zero random id", () => {
    let calls = 0;
    vi.spyOn(crypto, "getRandomValues").mockImplementation(((array: Uint8Array) => {
      calls += 1;
      array.fill(calls === 1 ? 0 : 7);
      return array;
    }) as never);
    const scope = beginJobScope({ jobName: "tick", requestId: "job-1" });
    expect(scope.trace.traceId).toBe("07".repeat(16));
  });
});

describe("request scope", () => {
  it("continues a valid incoming trace and starts a new one otherwise", () => {
    const continued = beginRequestScope(
      new Request("http://localhost/items", {
        headers: { traceparent: `00-${TRACE_ID}-${SPAN_ID}-00` },
      }),
    );
    expect(continued.trace).toMatchObject({
      invalidTraceparent: false,
      parentSpanId: SPAN_ID,
      sampled: false,
      traceId: TRACE_ID,
    });
    expect(continued.trace.spanId).toMatch(/^[0-9a-f]{16}$/u);
    expect(continued.route).toBe("unmatched");
    expect(continued.transport).toBe("fetch");

    const invalid = beginRequestScope(
      new Request("http://localhost/items", { headers: { traceparent: "junk" } }),
    );
    expect(invalid.trace.invalidTraceparent).toBe(true);
    expect(invalid.trace.parentSpanId).toBeNull();
    expect(invalid.trace.traceId).not.toBe(TRACE_ID);

    const fresh = beginRequestScope(new Request("http://localhost/items"));
    expect(fresh.trace.invalidTraceparent).toBe(false);
    expect(fresh.trace.sampled).toBe(true);
  });

  it("returns one scope per request and upgrades registration and transport", () => {
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request, { transport: "page" });
    expect(scopeOfRequest(request)).toBe(scope);
    expect(scopeOfSnapshot(requestSnapshot(request))).toBe(scope);
    expect(scopeOfRequest(new Request("http://localhost/other"))).toBeUndefined();
    const registered: Promise<void>[] = [];
    const again = beginRequestScope(request, {
      execution: {
        waitUntil: (promise: Promise<unknown>): void => {
          registered.push(promise as Promise<void>);
        },
      },
      transport: "fetch",
    });
    expect(again).toBe(scope);
    expect(scope.transport).toBe("fetch");
    afterBestEffort(scope, () => undefined);
    flushAfter(scope);
    expect(registered).toHaveLength(1);
  });

  it("rejects an execution context without waitUntil", () => {
    expect(() =>
      beginRequestScope(new Request("http://localhost/items"), {
        execution: {} as never,
      }),
    ).toThrow("execution context must declare waitUntil(promise)");
  });
});

describe("scoped ctx", () => {
  it("layers request fields over the shared ctx", async () => {
    const base = { counters: { hits: 0 }, name: "app" };
    const request = new Request("http://localhost/items");
    const view = requestCtx(base, request);
    expect(view.name).toBe("app");
    expect(view.counters).toBe(base.counters);
    expect(requestCtx(base, request)).toBe(view);
    expect(scopedCtx(view, beginRequestScope(request))).toBe(view);
    let ran = false;
    view.afterBestEffort(() => {
      ran = true;
    });
    flushAfter(beginRequestScope(request));
    await drainAfterBestEffort(1000);
    expect(ran).toBe(true);
    expect("afterBestEffort" in base).toBe(false);
    expect("afterBestEffort" in view).toBe(true);
    expect("name" in view).toBe(true);
    expect(Object.keys(view).toSorted()).toEqual([
      "afterBestEffort",
      "counters",
      "fetch",
      "log",
      "name",
      "span",
    ]);
    expect(Object.getOwnPropertyDescriptor(view, "name")?.value).toBe("app");
    expect(Object.getOwnPropertyDescriptor(view, "afterBestEffort")?.enumerable).toBe(true);
    expect(Object.getOwnPropertyDescriptor(view, "missing")).toBeUndefined();
    const writable = view as { name: string };
    writable.name = "renamed";
    expect(base.name).toBe("renamed");
    expect(Reflect.set(view, "afterBestEffort", () => undefined)).toBe(false);
  });

  it("layers request fields over a frozen ctx with a frozen job queue", async () => {
    const sent: unknown[] = [];
    const queue = Object.freeze({
      enqueue: async (name: string, payload: unknown) => {
        sent.push({ name, payload });
        return { id: "job-1" };
      },
      label: "queue",
      pending: () => 0,
    });
    const base = Object.freeze({ jobQueue: queue, name: "app" });
    const view = requestCtx(base, new Request("http://localhost/items"));
    expect(view.name).toBe("app");
    await view.jobQueue.enqueue("tick", null);
    expect(sent).toEqual([{ name: "tick", payload: null }]);
    expect((view.jobQueue as unknown as { label: string }).label).toBe("queue");
    expect((view.jobQueue as unknown as { pending(): number }).pending()).toBe(0);
    expect(Object.keys(view).toSorted()).toEqual([
      "afterBestEffort",
      "fetch",
      "jobQueue",
      "log",
      "name",
      "span",
    ]);
    expect(Object.getOwnPropertyDescriptor(view, "name")).toMatchObject({
      configurable: true,
      value: "app",
      writable: false,
    });
    expect(Object.getPrototypeOf(view)).toBe(Object.prototype);
    expect("missing" in view).toBe(false);
    expect(Reflect.set(view, "name", "renamed")).toBe(false);
  });

  it("passes primitive ctx through and rejects reserved fields", () => {
    const scope = beginRequestScope(new Request("http://localhost/items"));
    expect(scopedCtx(null, scope)).toBeNull();
    expect(scopedCtx("ctx", scope)).toBe("ctx");
    expect(() => scopedCtx({ afterBestEffort: () => undefined }, scope)).toThrow(
      "ctx already declares afterBestEffort",
    );
  });

  it("scopes job handlers by job name", async () => {
    const scope = beginJobScope({ jobName: "sendMail", requestId: "job-9" });
    expect(scope).toMatchObject({ kind: "job", route: "sendMail", transport: "job" });
    const view = scopedCtx({ name: "app" }, scope);
    let ran = false;
    view.afterBestEffort(() => {
      ran = true;
    });
    flushAfter(scope);
    await drainAfterBestEffort(1000);
    expect(ran).toBe(true);
  });

  it("notifies after errors through hooks", () => {
    const seen: unknown[] = [];
    const snapshot = requestSnapshot(new Request("http://localhost/items"));
    notifyAfterError(
      {
        onAfterError: (...args: unknown[]) => {
          seen.push(args[0], (args[3] as { route: string }).route);
        },
      },
      {
        ctx: null,
        error: new Error("late"),
        info: { route: "/items", spanId: SPAN_ID, traceId: TRACE_ID, transport: "fetch" },
        snapshot,
      },
    );
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe("/items");
  });
});
