import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint } from "./index.ts";
import { v } from "@kamski-js/validation";
import { listen, sendFetchResponse } from "@kamski-js/core/node";
import { entryOf } from "./dispatch.test-helpers.ts";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

describe("security hardening coverage origins", () => {
  it("checks csrf origins and capped zero prefixes", async () => {
    const sessions = manager({
      slidingExpiration: { maxLifetimeSeconds: 7200, renewWithinSeconds: 60 },
      ttlSeconds: 3600,
    });
    await sessions.updateSession("0.00000000-0000-4000-8000-000000000000", { userId: "b" });
    const created = await sessions.createSession({ userId: "a" });
    const sessionReq = sessions.sessionRequirement();
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const pair = cookiePair(created.setCookie);
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const token = await sessions.issueCsrfToken(created.session.id);
    const origins = ["http://localhost", "not a url", "https://evil.example"];
    const results = await Promise.all(
      origins.map(async (origin) => {
        const request = new Request("http://localhost/", {
          headers: { cookie: pair, origin, "x-csrf-token": token },
          method: "POST",
        });
        return csrfReq.resolve(request, null, [session.value]);
      }),
    );
    expect(results.map((result) => result.ok)).toEqual([true, false, false]);
    const hostRequest = new Request("http://localhost/", {
      headers: {
        cookie: pair,
        host: "example.com",
        origin: "https://example.com",
        "x-csrf-token": token,
      },
      method: "POST",
    });
    expect((await csrfReq.resolve(hostRequest, null, [session.value])).ok).toBe(true);
    const brokenRequest = {
      headers: new Headers({ origin: "http://localhost", "x-csrf-token": token }),
      url: "not a url",
    } as Request;
    expect((await csrfReq.resolve(brokenRequest, null, [session.value])).ok).toBe(false);
    const originResults = await Promise.all(
      ["http://localhost?from=here", "http://localhost#fragment"].map(async (origin) => {
        const request = new Request("http://localhost/", {
          headers: { cookie: pair, origin, "x-csrf-token": token },
          method: "POST",
        });
        return (await csrfReq.resolve(request, null, [session.value])).ok;
      }),
    );
    expect(originResults).toEqual([true, true]);
  });

  it("cancels node streams on close", async () => {
    const listeners = new Map<string, () => void>();
    const res = {
      end: () => {},
      on: (name: string, listener: () => void) => {
        listeners.set(name, listener);
      },
      once: (name: string, listener: () => void) => {
        listeners.set(name, listener);
      },
      removeListener: (name: string) => {
        listeners.delete(name);
      },
      flushHeaders: () => {},
      setHeader: () => {},
      statusCode: 0,
      writableEnded: false,
      write: () => true,
      writeHead: () => {},
    };
    const sending = sendFetchResponse(
      { method: "GET" },
      res as never,
      new Response(new ReadableStream<Uint8Array>({ start: () => {} })),
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    listeners.get("close")?.();
    await sending;
  });
});

describe("dispatch security header branches", () => {
  it("keeps declared security headers and merges input issues", async () => {
    const sessions = manager();
    const ep = defineEndpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        input: {
          params: v.object({ id: v.coerce.number() }),
          query: v.object({ n: v.coerce.number() }),
        },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/items/[id]",
        responseHeaders: { "cache-control": "Caching policy." },
      },
      async () => Response.json({ ok: true }, { headers: { "cache-control": "private" } }),
    );
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const dispatch = createDispatcher([entryOf(ep)], null);
    const ok = await dispatch(requestWithCookie(pair, "/items/1?n=2"));
    expect(ok.headers.get("cache-control")).toBe("private");
    const bad = await dispatch(requestWithCookie(pair, "/items/nope?n=also-nope"));
    expect(bad.status).toBe(400);
    const mixed = await dispatch(requestWithCookie(pair, "/items/1?n=nope"));
    expect(mixed.status).toBe(400);
    const mixedParams = await dispatch(requestWithCookie(pair, "/items/nope?n=2"));
    expect(mixedParams.status).toBe(400);
  });
});

describe("dispatch issue cap", () => {
  it("caps merged validation issues", async () => {
    const shape: Record<string, ReturnType<typeof v.string>> = {};
    const value: Record<string, number> = {};
    for (let i = 0; i < 120; i += 1) {
      shape[`f${i}`] = v.string();
      value[`f${i}`] = i;
    }
    const queryEntries = Object.keys(shape).map((key) => [key, v.number()]);
    const queryShape = Object.fromEntries(queryEntries);
    const ep = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object(shape), query: v.object(queryShape) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/many",
      },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(ep)], null);
    const query = Object.keys(value)
      .map((key) => `${key}=1`)
      .join("&");
    const response = await dispatch(
      new Request(`http://localhost/many?${query}`, {
        body: JSON.stringify(value),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: unknown[] };
    expect(body.issues).toHaveLength(100);
  });
});

describe("dispatch immutable header branches", () => {
  it("adds security headers to public immutable responses", async () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/go" },
      async () => Response.redirect("http://localhost/next", 302),
    );
    const response = await createDispatcher(
      [entryOf(ep)],
      null,
    )(new Request("http://localhost/go"));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBeNull();
  });
});

describe("node bad request targets", () => {
  it("answers 400 for non-origin-form targets", async () => {
    const server = await listen(async () => new Response("ok"), { port: 0 });
    try {
      const { connect } = await import("node:net");
      const response = await new Promise<string>((resolve) => {
        const socket = connect(server.port, "127.0.0.1", () => {
          socket.end(
            "GET //evil.example/ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
          );
        });
        let text = "";
        socket.on("data", (chunk) => {
          text += String(chunk);
        });
        socket.on("end", () => {
          resolve(text);
        });
      });
      expect(response).toContain("400");
    } finally {
      await server.close();
    }
  });
});
