import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryLogger,
  defineEndpoint,
  defineObservability,
  dispatchSocket,
  drainAfterBestEffort,
  routeEntries,
  socket,
  type RequestCtx,
} from "./index.ts";
import { fakeTransport } from "./socket.test-helpers.ts";
import { createTestClient } from "./testing.ts";

interface BaseCtx {
  events: string[];
}

type AppCtx = RequestCtx<BaseCtx>;

const cleanupEndpoint = defineEndpoint(
  {
    auth: "public",
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/cleanup",
  },
  (_input, ctx: Readonly<AppCtx>): { ok: true } => {
    ctx.afterBestEffort(() => {
      ctx.events.push("after");
    });
    ctx.events.push("handler");
    return { ok: true };
  },
);

const failingAfterEndpoint = defineEndpoint(
  {
    auth: "public",
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/failing-after",
  },
  (_input, ctx: Readonly<AppCtx>): { ok: true } => {
    ctx.afterBestEffort(() => {
      throw new Error("cleanup failed");
    });
    return { ok: true };
  },
);

describe("afterBestEffort in dispatch", () => {
  it("runs after the response and drains through the test client", async () => {
    const ctx: BaseCtx = { events: [] };
    const client = createTestClient([cleanupEndpoint], { ctx });
    const response = await client.request("POST", "/cleanup");
    expect(response.status).toBe(200);
    await client.drainAfter(1000);
    expect(ctx.events).toEqual(["handler", "after"]);
  });

  it("registers with the execution context waitUntil", async () => {
    const ctx: BaseCtx = { events: [] };
    const registered: Promise<unknown>[] = [];
    const dispatch = createDispatcher(routeEntries([cleanupEndpoint]), ctx, {
      execution: {
        waitUntil: (promise: Promise<unknown>): void => {
          registered.push(promise);
        },
      },
    });
    const response = await dispatch(new Request("http://localhost/cleanup", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(registered).toHaveLength(1);
    await registered[0];
    expect(ctx.events).toEqual(["handler", "after"]);
  });

  it("keeps the response when an after task fails and logs it", async () => {
    const logger = createMemoryLogger();
    const ctx: BaseCtx = { events: [] };
    const dispatch = createDispatcher(routeEntries([failingAfterEndpoint]), ctx, {
      hooks: defineObservability({ logger }),
    });
    const response = await dispatch(
      new Request("http://localhost/failing-after", { method: "POST" }),
    );
    expect(response.status).toBe(200);
    await drainAfterBestEffort(1000);
    expect(logger.records).toContainEqual(
      expect.objectContaining({
        errorMessage: "cleanup failed",
        event: "http.after.failed",
        level: "error",
      }),
    );
  });
});

describe("afterBestEffort in socket dispatch", () => {
  it("reports socket after failures through hooks", async () => {
    const failures: unknown[] = [];
    const messages = socket({
      receive: v.object({ text: v.string() }),
      send: v.object({ text: v.string() }),
    });
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: messages,
        path: "/api/room",
      },
      (_input, ctx: Readonly<AppCtx>) => {
        ctx.afterBestEffort(() => {
          throw new Error("socket cleanup failed");
        });
      },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/room"),
      {
        ctx: { events: [] },
        hooks: {
          onAfterError: (error) => {
            failures.push(error);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toMatchObject({ accepted: true });
    await drainAfterBestEffort(1000);
    expect(failures).toHaveLength(1);
    expect((failures[0] as Error).message).toBe("socket cleanup failed");
  });
});
