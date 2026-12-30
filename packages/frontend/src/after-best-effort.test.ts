import { describe, expect, it } from "vite-plus/test";
import { defineJobs, drainAfterBestEffort, type DispatchHooks } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { requestCtx } from "@kamski-js/core/internal";
import { resolveConfig, type KamskiConfig } from "./config.ts";
import { createRouter } from "./routing/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "./routing/runtime.ts";
import { fakeEntry as fakeEntryBase, noStatic, rendered } from "./runtime.test-helpers.ts";
import { withHooks } from "./routing/with-hooks.ts";
import { createWorker } from "./server/cloudflare.ts";

const config: KamskiConfig = resolveConfig({ title: "after test" });

interface BaseCtx {
  events: string[];
}

function fakeEntry(base: BaseCtx, overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return fakeEntryBase({
    getCtx: async () => base,
    renderRuntimeRoute: async (...args) => {
      const [pattern] = args;
      const request = args.at(3) as Request;
      await Promise.resolve();
      const ctx = requestCtx(base, request);
      if (pattern === "/live") {
        ctx.afterBestEffort(() => {
          base.events.push("after");
        });
        base.events.push("load");
        return rendered("live title", "live-body");
      }
      if (pattern === "/failing") {
        ctx.afterBestEffort(() => {
          throw new Error("page cleanup failed");
        });
        return rendered("failing title", "failing-body");
      }
      return { skipped: true };
    },
    ...overrides,
  });
}

function fakeApp(entry: RuntimeEntry, hooks: DispatchHooks | null = null): RuntimeApp {
  return {
    config,
    entry,
    hasError: false,
    hasNotfound: false,
    hooks,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/failing", value: "/failing" },
    ]),
  };
}

describe("afterBestEffort in the page runtime", () => {
  it("flushes page tasks after the response without hooks", async () => {
    const base: BaseCtx = { events: [] };
    const handler = createRuntimeHandler(fakeApp(fakeEntry(base)), noStatic);
    const response = await handler(new Request("http://localhost/live"));
    expect(response.status).toBe(200);
    await drainAfterBestEffort(1000);
    expect(base.events).toEqual(["load", "after"]);
  });

  it("registers page tasks with the execution context waitUntil", async () => {
    const base: BaseCtx = { events: [] };
    const registered: Promise<unknown>[] = [];
    const handler = createRuntimeHandler(fakeApp(fakeEntry(base)), noStatic);
    const response = await handler(new Request("http://localhost/live"), {
      waitUntil: (promise: Promise<unknown>): void => {
        registered.push(promise);
      },
    });
    expect(response.status).toBe(200);
    expect(registered).toHaveLength(1);
    await registered[0];
    expect(base.events).toEqual(["load", "after"]);
  });

  it("reports page after failures through hooks", async () => {
    const base: BaseCtx = { events: [] };
    const failures: unknown[] = [];
    const hooks: DispatchHooks = {
      onAfterError: (error) => {
        failures.push(error);
      },
    };
    const handler = createRuntimeHandler(fakeApp(fakeEntry(base), hooks), noStatic);
    const response = await handler(new Request("http://localhost/failing"));
    expect(response.status).toBe(200);
    await drainAfterBestEffort(1000);
    expect(failures).toHaveLength(1);
    expect((failures[0] as Error).message).toBe("page cleanup failed");
  });
});

describe("afterBestEffort in withHooks and worker jobs", () => {
  it("reports after failures through withHooks", async () => {
    const base: BaseCtx = { events: [] };
    const failures: unknown[] = [];
    const response = await withHooks({
      entry: { getCtx: async () => base },
      errorResponse: async () => new Response("error", { status: 500 }),
      hooks: {
        onAfterError: (error) => {
          failures.push(error);
        },
      },
      produce: async (request) => {
        requestCtx(base, request).afterBestEffort(() => {
          throw new Error("withHooks cleanup failed");
        });
        return new Response("ok");
      },
      request: new Request("http://localhost/live"),
    });
    expect(response.status).toBe(200);
    await drainAfterBestEffort(1000);
    expect(failures).toHaveLength(1);
  });

  it("registers job after tasks with the worker execution context", async () => {
    const done: string[] = [];
    const jobs = defineJobs({
      jobs: {
        cleanup: {
          handler: (ctx: { afterBestEffort(task: () => void): void }) => {
            ctx.afterBestEffort(() => {
              done.push("after");
            });
            done.push("ran");
          },
          payload: v.null(),
        },
      },
      schedules: [
        {
          cron: "0 * * * *",
          delivery: "direct",
          job: "cleanup",
          payload: null,
          timeZone: "UTC",
        },
      ],
    });
    const worker = createWorker({
      config,
      entry: fakeEntry({ events: [] }, { getCtx: async () => ({}), jobs }),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const waits: Promise<unknown>[] = [];
    const execution = {
      waitUntil: (promise: Promise<unknown>): void => {
        waits.push(promise);
      },
    };
    await worker.scheduled({ cron: "0 * * * *", scheduledTime: 0 }, {}, execution);
    await Promise.all(waits);
    expect(done).toEqual(["ran", "after"]);
    done.length = 0;
    waits.length = 0;
    await worker.queue(
      {
        messages: [
          {
            ack: () => undefined,
            attempts: 1,
            body: { id: "1", name: "cleanup", payload: null },
            retry: () => undefined,
          },
        ],
        queue: "jobs",
      },
      {},
      execution,
    );
    await Promise.all(waits);
    expect(done).toEqual(["ran", "after"]);
  });
});
