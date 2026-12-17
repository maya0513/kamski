import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  defineEndpoint,
  defineRequirement,
  sse,
  isSseEventValidationError,
  type SseEventValidationError,
  type DispatchHooks,
  type Endpoint,
  type SseEventOf,
} from "../src/index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch-helpers.ts";

const discovery = v.object({ find: v.string(), sector: v.string() }),
  events = { discovery };

type Events = typeof events;

async function* sourceOf(items: readonly unknown[]): AsyncGenerator {
  for (const item of items) {
    yield item;
  }
}

function streamEndpoint(items: readonly unknown[]): Endpoint {
  return defineEndpoint(
    { auth: "public", method: "GET", output: sse(events), path: "/events" },
    (): AsyncIterable<SseEventOf<Events>> => sourceOf(items) as AsyncIterable<SseEventOf<Events>>,
  );
}

describe("declared sse endpoints", () => {
  it("streams validated events as server-sent events and strips undeclared keys", async () => {
    const ep = defineEndpoint(
        { auth: "public", method: "GET", output: sse(events), path: "/events" },
        async function* ep() {
          yield {
            data: {
              find: "a tooth",
              sector: "Sector 7",
              secret: "nononononononononononononononono",
            } as {
              find: string;
              sector: string;
            },
            event: "discovery",
          };
        },
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    await expect(response.text()).resolves.toBe(
      'event: discovery\ndata: {"find":"a tooth","sector":"Sector 7"}\n\n',
    );
  });

  it("drops invalid and undeclared events, notifies onError, and keeps streaming", async () => {
    const errors: unknown[] = [],
      hooks: DispatchHooks = {
        onError: (error) => {
          errors.push(error);
        },
      },
      ep = streamEndpoint([
        { data: { find: "a tooth", sector: "Sector 7" }, event: "discovery" },
        { data: { find: 42, sector: "Sector 7" }, event: "discovery" },
        { data: { find: "a claw", sector: "Sector 9" }, event: "mystery" },
        { data: { find: "a claw", sector: "Sector 9" }, event: "discovery" },
      ]),
      handler = createDispatcher([entryOf(ep)], null, { hooks }),
      response = await handler(new Request("http://localhost/events")),
      text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("a tooth");
    expect(text).toContain("a claw");
    expect(text).not.toContain("42");
    expect(text).not.toContain("mystery");
    expect(errors).toHaveLength(2);
    expect(isSseEventValidationError(errors[0])).toBe(true);
    expect(isSseEventValidationError(errors[1])).toBe(true);
    expect((errors[0] as SseEventValidationError).event).toBe("discovery");
    expect((errors[1] as SseEventValidationError).event).toBe("mystery");
    expect((errors[1] as SseEventValidationError).issues[0]?.code).toBe("undeclared_event");
  });

  it("drops invalid events silently when no hooks are registered", async () => {
    const ep = streamEndpoint([
        { data: { find: 42, sector: "Sector 7" }, event: "discovery" },
        { data: { find: "a tooth", sector: "Sector 7" }, event: "discovery" },
      ]),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    await expect(response.text()).resolves.toBe(
      'event: discovery\ndata: {"find":"a tooth","sector":"Sector 7"}\n\n',
    );
  });

  it("fails with response_validation_failed when the handler returns a Response", async () => {
    const ep = defineEndpoint(
        { auth: "public", method: "GET", output: sse(events), path: "/events" },
        (async (): Promise<Response> => new Response("nope")) as never,
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("fails with response_validation_failed when the handler returns a plain value", async () => {
    const ep = defineEndpoint(
        { auth: "public", method: "GET", output: sse(events), path: "/events" },
        (async (): Promise<{ not: string }> => ({ not: "a stream" })) as never,
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("fails with response_validation_failed when the handler returns null", async () => {
    const ep = defineEndpoint(
        { auth: "public", method: "GET", output: sse(events), path: "/events" },
        (async (): Promise<null> => null) as never,
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("fails with response_validation_failed when the handler returns a function carrying an async iterator", async () => {
    const carrier = Object.assign(() => null, {
      async *[Symbol.asyncIterator]() {
        yield { data: { find: 42, sector: "Sector 7" }, event: "discovery" };
      },
    });
    const ep = defineEndpoint(
        { auth: "public", method: "GET", output: sse(events), path: "/events" },
        (async () => carrier) as never,
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("still runs requirements before streaming", async () => {
    const deny = defineRequirement<never, unknown>("deny", () => ({
        ok: false,
        response: new Response("no", { status: 401 }),
      })),
      ep = defineEndpoint(
        { auth: { requires: [deny] }, method: "GET", output: sse(events), path: "/events" },
        async function* ep() {
          yield { data: { find: "a tooth", sector: "Sector 7" }, event: "discovery" };
        },
      ),
      handler = createDispatcher([entryOf(ep)], null),
      response = await handler(new Request("http://localhost/events"));
    expect(response.status).toBe(401);
    await expect(response.text()).resolves.toBe("no");
  });
});
