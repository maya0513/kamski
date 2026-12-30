import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  defineEndpoint,
  multipart,
  noContent,
  raw,
  sse,
  withResponse,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { readBodyValue } from "./endpoints/body.ts";
import { applyQueuedSetCookies, queueResponseSetCookie } from "@kamski-js/core/internal";
import { entryOf } from "./dispatch.test-helpers.ts";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

describe("mutation security body and dispatch", () => {
  it("accepts exact json media types and rejects lookalikes", async () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ name: v.string() }),
        path: "/echo",
      },
      async (input) => input.body,
    );
    const dispatch = createDispatcher([entryOf(ep)], null);
    const send = async (contentType: string): Promise<Response> =>
      dispatch(
        new Request("http://localhost/echo", {
          body: JSON.stringify({ name: "a" }),
          headers: { "content-type": contentType },
          method: "POST",
        }),
      );
    expect((await send("application/vnd.api+json; charset=utf-8")).status).toBe(200);
    expect((await send("application/json ; charset=utf-8")).status).toBe(200);
    expect((await send("+json")).status).toBe(415);
    expect((await send("application/jsonx")).status).toBe(415);
    expect((await send("x/application/vnd.api+json")).status).toBe(415);
    expect((await send("application/vnd.api+jsonx")).status).toBe(415);
  });

  it("waits for body reader cancellation on overflow", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      cancel: async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
        cancelled = true;
      },
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789"));
      },
    });
    const outcome = await readBodyValue(
      v.object({ name: v.string() }),
      new Request("http://localhost/echo", {
        body: stream,
        duplex: "half",
        headers: { "content-type": "application/json" },
        method: "POST",
      } as RequestInit),
      { arrayKeys: new Set(), maxBodyBytes: 4 },
    );
    expect(outcome.response?.status).toBe(413);
    expect(cancelled).toBe(true);
  });

  it("preserves multipart field descriptors", async () => {
    let captured: Record<string, unknown> | undefined;
    const schema = v.object({ name: v.string(), tags: v.array(v.string()) });
    const originalRunAt = schema.runAt.bind(schema);
    schema.runAt = (value, path) => {
      captured = value as Record<string, unknown>;
      return originalRunAt(value, path);
    };
    const form = new FormData();
    form.append("name", "a");
    form.append("tags", "x");
    form.append("tags", "y");
    const outcome = await readBodyValue(
      multipart(schema),
      new Request("http://localhost/upload", { body: form, method: "POST" }),
      { arrayKeys: new Set(["tags"]), maxBodyBytes: 10_000 },
    );
    expect(outcome.value).toEqual({ name: "a", tags: ["x", "y"] });
    expect(Object.getOwnPropertyDescriptor(captured, "name")).toMatchObject({
      configurable: true,
      enumerable: true,
      writable: true,
    });
    expect(Object.getOwnPropertyDescriptor(captured, "tags")).toMatchObject({
      configurable: true,
      enumerable: true,
      writable: true,
    });
  });

  it("sets exact security headers on mutable public and required responses", async () => {
    const sessions = manager();
    const pub = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/pub" },
      async () => ({ ok: true }),
    );
    const req = defineEndpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/req",
      },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(pub), entryOf(req)], null);
    const pubRes = await dispatch(new Request("http://localhost/pub"));
    expect(pubRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(pubRes.headers.get("cache-control")).toBeNull();
    const created = await sessions.createSession({ userId: "a" });
    const reqRes = await dispatch(requestWithCookie(cookiePair(created.setCookie), "/req"));
    expect(reqRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(reqRes.headers.get("cache-control")).toBe("no-store");
  });

  it("preserves set-cookie values when cloning immutable dispatch responses", async () => {
    const sessions = manager();
    const ep = defineEndpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/go",
      },
      async (): Promise<Response> => {
        const response = Response.redirect("http://localhost/next", 302);
        return response;
      },
    );
    const created = await sessions.createSession({ userId: "a" });
    const request = requestWithCookie(cookiePair(created.setCookie), "/go");
    queueResponseSetCookie(request, "queued=1; Path=/");
    const response = await createDispatcher([entryOf(ep)], null)(request);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.getSetCookie()).toContain("queued=1; Path=/");
  });
});

describe("mutation security response validation", () => {
  it("returns exact response validation errors", async () => {
    const rawEp = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw" },
      async () => new Response("x", { headers: { "content-type": " TEXT/PLAIN ; charset=utf-8" } }),
    );
    const rawBad = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw-bad" },
      async () => new Response(new Uint8Array([120])),
    );
    const tickSchema = v.object({ n: v.number() });
    const sseEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse({ tick: tickSchema }),
        path: "/events",
      },
      async () => ({}) as never,
    );
    const wrapped = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/wrapped" },
      (async () =>
        withResponse({ ok: true }, { headers: { "Content-Type": "text/html" } })) as never,
    );
    const dispatch = createDispatcher(
      [entryOf(rawEp), entryOf(rawBad), entryOf(sseEp), entryOf(wrapped)],
      null,
    );
    expect((await dispatch(new Request("http://localhost/raw"))).status).toBe(200);
    const responses = await Promise.all(
      ["/raw-bad", "/events", "/wrapped"].map(async (path) =>
        dispatch(new Request(`http://localhost${path}`)),
      ),
    );
    for (const response of responses) {
      expect(response.status).toBe(500);
    }
    const bodies = await Promise.all(responses.map(async (response) => response.json()));
    expect(bodies).toEqual([
      { error: "response_validation_failed" },
      { error: "response_validation_failed" },
      { error: "response_validation_failed" },
    ]);
  });

  it("allows session-only HEAD and OPTIONS endpoints", () => {
    const sessions = manager();
    expect(() =>
      defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          method: "HEAD",
          output: noContent(),
          path: "/head",
        },
        async () => undefined,
      ),
    ).not.toThrow();
    expect(() =>
      defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          method: "OPTIONS",
          output: v.object({ ok: v.boolean() }),
          path: "/options",
        },
        async () => ({ ok: true }),
      ),
    ).not.toThrow();
    expect(() =>
      defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/post",
        },
        async () => ({ ok: true }),
      ),
    ).toThrow("without a CSRF requirement");
  });

  it("validates raw media types at both ends", () => {
    expect(() => raw("text/plain; charset=utf-8")).not.toThrow();
    expect(() => raw("xtext/plain")).not.toThrow();
    expect(() => raw(" text/plain")).toThrow("raw content type must be a media type");
    expect(() => raw("text/plain ")).toThrow("raw content type must be a media type");
    expect(() => raw("text/plain;charset=utf-8")).not.toThrow();
    expect(() => raw("text/plain ;")).not.toThrow();
    expect(() => raw("text/plain x")).toThrow("raw content type must be a media type");
  });

  it("keeps queued cookie application exact", () => {
    const request = new Request("http://localhost/");
    const response = new Response("ok", { headers: { "set-cookie": "a=1; Path=/" } });
    expect(applyQueuedSetCookies(request, response)).toBe(response);
    queueResponseSetCookie(request, "b=2; Path=/");
    const applied = applyQueuedSetCookies(request, response);
    expect(applied.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    const immutableRequest = new Request("http://localhost/");
    queueResponseSetCookie(immutableRequest, "c=3; Path=/");
    const immutable = Response.redirect("http://localhost/next", 302);
    const cloned = applyQueuedSetCookies(immutableRequest, immutable);
    expect(cloned.headers.getSetCookie()).toEqual(["c=3; Path=/"]);
  });
});
