import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  afterBestEffort,
  beginRequestScope,
  drainAfterBestEffort,
  flushAfter,
  pendingAfterCount,
} from "./request-scope.ts";
import { markWorkersRuntime, resetStoreScopeGuard } from "./store-scope.ts";
import { v } from "@kamski-js/validation";
import { defineJobs } from "./jobs.ts";
import { enqueueTraceOf, withEnqueueTrace } from "./job-queue.ts";

afterEach(async () => {
  resetStoreScopeGuard();
  await drainAfterBestEffort(1000);
  vi.restoreAllMocks();
});

describe("afterBestEffort", () => {
  it("runs tasks after the flush and drains them on Node", async () => {
    const scope = beginRequestScope(new Request("http://localhost/items"));
    const order: string[] = [];
    afterBestEffort(scope, async () => {
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 5);
      });
      order.push("after");
    });
    order.push("response");
    flushAfter(scope);
    expect(pendingAfterCount()).toBe(1);
    await drainAfterBestEffort(1000);
    expect(order).toEqual(["response", "after"]);
    expect(pendingAfterCount()).toBe(0);
  });

  it("registers the task promise with waitUntil before it settles", async () => {
    const registered: Promise<unknown>[] = [];
    const scope = beginRequestScope(new Request("http://localhost/items"), {
      execution: {
        waitUntil: (promise: Promise<unknown>): void => {
          registered.push(promise);
        },
      },
    });
    let release: (() => void) | null = null;
    afterBestEffort(
      scope,
      async () =>
        new Promise<void>((resolvePromise) => {
          release = resolvePromise;
        }),
    );
    flushAfter(scope);
    expect(registered).toHaveLength(1);
    let settled = false;
    const watching = registered[0]?.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    (release as (() => void) | null)?.();
    await watching;
    expect(settled).toBe(true);
  });
});

describe("afterBestEffort failures", () => {
  it("reports task failures to the observability hook without rejecting", async () => {
    const scope = beginRequestScope(new Request("http://localhost/items"));
    scope.route = "/items";
    const failures: { error: unknown; info: unknown }[] = [];
    scope.onAfterError = (error, info): void => {
      failures.push({ error, info });
    };
    afterBestEffort(scope, () => {
      throw new Error("after failed");
    });
    flushAfter(scope);
    await drainAfterBestEffort(1000);
    expect(failures).toHaveLength(1);
    const failure = failures[0] as { error: Error; info: unknown };
    expect(failure.error.message).toBe("after failed");
    expect(failure.info).toMatchObject({
      route: "/items",
      traceId: scope.trace.traceId,
      transport: "fetch",
    });
  });

  it("falls back to the process log when no hook receives the failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation((): void => undefined);
    const scope = beginRequestScope(new Request("http://localhost/items"));
    afterBestEffort(scope, async () => {
      throw new Error("unobserved");
    });
    flushAfter(scope);
    await drainAfterBestEffort(1000);
    expect(log).toHaveBeenCalledWith("afterBestEffort task failed", expect.any(Error));

    const throwing = beginRequestScope(new Request("http://localhost/other"));
    throwing.onAfterError = (): void => {
      throw new Error("hook failed");
    };
    afterBestEffort(throwing, () => {
      throw new Error("task failed");
    });
    flushAfter(throwing);
    await drainAfterBestEffort(1000);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it("does not run a task whose registration fails", async () => {
    const scope = beginRequestScope(new Request("http://localhost/items"), {
      registerAfter: () => {
        throw new Error("waitUntil refused");
      },
    });
    const failures: unknown[] = [];
    scope.onAfterError = (error): void => {
      failures.push(error);
    };
    let ran = false;
    afterBestEffort(scope, () => {
      ran = true;
    });
    flushAfter(scope);
    await drainAfterBestEffort(1000);
    expect(ran).toBe(false);
    expect((failures[0] as Error).message).toBe("waitUntil refused");
  });

  it("starts registrations made after the flush immediately", async () => {
    const scope = beginRequestScope(new Request("http://localhost/items"));
    flushAfter(scope);
    let ran = false;
    afterBestEffort(scope, () => {
      ran = true;
    });
    await drainAfterBestEffort(1000);
    expect(ran).toBe(true);
  });

  it("rejects a non-function task and unregistrable transports", () => {
    const scope = beginRequestScope(new Request("http://localhost/items"));
    expect(() => {
      afterBestEffort(scope, "later" as never);
    }).toThrow("afterBestEffort must declare a function");
    const unavailable = beginRequestScope(new Request("http://localhost/static"), {
      registerAfter: "unavailable",
      transport: "static",
    });
    expect(() => {
      afterBestEffort(unavailable, () => undefined);
    }).toThrow("afterBestEffort cannot be registered on this transport");
    markWorkersRuntime();
    const workers = beginRequestScope(new Request("http://localhost/worker"));
    expect(() => {
      afterBestEffort(workers, () => undefined);
    }).toThrow("without an execution context on Workers");
  });

  it("drains with a timeout and validates it", async () => {
    await expect(drainAfterBestEffort(0)).rejects.toThrow(
      "drainAfterBestEffort timeoutMs must be a positive integer",
    );
    const scope = beginRequestScope(new Request("http://localhost/slow"));
    afterBestEffort(
      scope,
      async () =>
        new Promise<void>((resolvePromise) => {
          setTimeout(resolvePromise, 50);
        }),
    );
    flushAfter(scope);
    await drainAfterBestEffort(5);
    expect(pendingAfterCount()).toBe(1);
    await drainAfterBestEffort(1000);
    expect(pendingAfterCount()).toBe(0);
  });
});

describe("afterBestEffort tracking", () => {
  it("waits for every tracked task before draining", async () => {
    const scope = beginRequestScope(new Request("http://localhost/pair"));
    afterBestEffort(scope, async () => {
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 1);
      });
    });
    afterBestEffort(scope, async () => {
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 20);
      });
    });
    flushAfter(scope);
    await drainAfterBestEffort(1000);
    expect(pendingAfterCount()).toBe(0);
  });

  it("reports job after failures through the jobs onError", async () => {
    const failures: { error: unknown; name: string }[] = [];
    const jobs = defineJobs<{ done: string[] }, { cleanup: null }>({
      jobs: {
        cleanup: {
          handler: (ctx) => {
            ctx.afterBestEffort(() => {
              throw new Error("job cleanup failed");
            });
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
      onError: (error, job) => {
        failures.push({ error, name: job.name });
      },
    });
    const ctx = { done: [] as string[] };
    await jobs.run(ctx, "cleanup", null);
    await drainAfterBestEffort(1000);
    expect(ctx.done).toEqual(["ran"]);
    expect(failures).toHaveLength(1);
    const failure = failures[0] as { error: Error; name: string };
    expect(failure.name).toBe("cleanup");
    expect(failure.error.message).toBe("job cleanup failed");
  });
});

describe("enqueue trace channel", () => {
  it("carries registerAfter only when declared", () => {
    expect(enqueueTraceOf(undefined)).toEqual({});
    expect(withEnqueueTrace(undefined, {})).toEqual({});
    const registered: Promise<unknown>[] = [];
    const registerAfter = (promise: Promise<unknown>): void => {
      registered.push(promise);
    };
    const options = withEnqueueTrace({ delayMs: 5 }, { registerAfter });
    expect(options.delayMs).toBe(5);
    expect(enqueueTraceOf(options).registerAfter).toBe(registerAfter);
    expect(enqueueTraceOf({ delayMs: 1 })).toEqual({});
    expect(registered).toEqual([]);
  });
});
