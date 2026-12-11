import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { discoverEndpoints } from "../src/build/discovery.ts";
import {
  createDispatcher,
  createMemorySessionStore,
  endpoint,
  parseCookies,
  raw,
  v,
  withResponse,
} from "../src/index.ts";
import { applyQueuedSetCookies, queueResponseSetCookie } from "../src/endpoints/queued-cookies.ts";
import { arrayFieldKeys, matchSegments } from "../src/routing/match.ts";
import { requestSnapshot } from "../src/server/hooks.ts";
import { listen, sendFetchResponse, toFetchRequest } from "../src/server/node.ts";
import { entryOf } from "./dispatch-helpers.ts";
import { cookiePair, manager, requestWithCookie } from "./session-helpers.ts";

async function readWithPair(sessions: ReturnType<typeof manager>, pair: string): Promise<unknown> {
  return sessions.readSession(requestWithCookie(pair));
}

describe("security hardening coverage", () => {
  it("fails closed on repeated cookie names", () => {
    const request = new Request("http://localhost/", {
      headers: { cookie: "a=1; a=2; a=3; b=4" },
    });
    expect(parseCookies(request).get("b")).toBe("4");
    expect(parseCookies(request).has("a")).toBe(false);
  });

  it("bounds and clones memory sessions", async () => {
    expect(() => createMemorySessionStore({ maxEntries: 0 })).toThrow("positive integer");
    const store = createMemorySessionStore<{ n: number }>({ maxEntries: 1 });
    await store.set("a", { n: 1 });
    await store.set("b", { n: 2 });
    expect(await store.get("a")).toBeUndefined();
    expect(await store.get("b")).toEqual({ data: { n: 2 }, expiresAt: undefined });
    const fnStore = createMemorySessionStore<() => number>();
    const marker = 7;
    const fn = (): number => marker;
    await fnStore.set("f", fn);
    expect((await fnStore.get("f"))?.data).toBe(fn);
  });

  it("rotates sessions and refuses to resurrect missing sessions on update", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const rotated = await sessions.rotateSession(requestWithCookie(cookiePair(created.setCookie)), {
      userId: "b",
    });
    expect(rotated.session.id).not.toBe(created.session.id);
    const createdPair = cookiePair(created.setCookie);
    expect(await readWithPair(sessions, createdPair)).toBeNull();
    const anonymous = await sessions.rotateSession(new Request("http://localhost/"), {
      userId: "c",
    });
    expect(anonymous.session.data.userId).toBe("c");
    await sessions.updateSession("missing", { userId: "x" });
    const rotatedPair = cookiePair(rotated.setCookie);
    expect(await readWithPair(sessions, rotatedPair)).toEqual({
      data: { userId: "b" },
      id: rotated.session.id,
    });
  });

  it("refuses capped updates for missing sessions and malformed creation prefixes", async () => {
    const sessions = manager({
      slidingExpiration: { maxLifetimeSeconds: 7200, renewWithinSeconds: 60 },
      ttlSeconds: 3600,
    });
    const created = await sessions.createSession({ userId: "a" });
    await sessions.destroySessionById(created.session.id);
    await sessions.updateSession(created.session.id, { userId: "b" });
    const createdPair = cookiePair(created.setCookie);
    expect(await readWithPair(sessions, createdPair)).toBeNull();
    await sessions.updateSession("not-a-time.00000000-0000-4000-8000-000000000000", {
      userId: "b",
    });
  });

  it("requires CSRF beside session on state-changing endpoints", () => {
    const sessions = manager();
    expect(() =>
      endpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/logout",
        },
        async () => ({ ok: true }),
      ),
    ).toThrow("without a CSRF requirement");
    expect(() => raw("not a media type")).toThrow("raw content type is invalid");
  });

  it("rejects untyped bodies, wrapped content types, and invalid dispatcher limits", async () => {
    const echo = endpoint(
      {
        auth: "public",
        input: { body: v.object({ name: v.string() }) },
        method: "POST",
        output: v.object({ name: v.string() }),
        path: "/echo",
      },
      async (input) => input.body,
    );
    const dispatch = createDispatcher([entryOf(echo)], null);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"name":"a"}'));
        controller.close();
      },
    });
    const untyped = await dispatch(
      new Request("http://localhost/echo", {
        body: stream,
        duplex: "half",
        method: "POST",
      } as RequestInit),
    );
    expect(untyped.status).toBe(415);
    await expect(
      createDispatcher([], null, { maxBodyBytes: 0 })(new Request("http://localhost/")),
    ).rejects.toThrow("positive integer");
    const wrapped = endpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/wrapped" },
      async () => withResponse({ ok: true }, { headers: { "Content-Type": "text/html" } }),
    );
    const res = await createDispatcher(
      [entryOf(wrapped)],
      null,
    )(new Request("http://localhost/wrapped"));
    expect(res.status).toBe(500);
  });

  it("clones immutable responses when adding security headers and queued cookies", async () => {
    const sessions = manager();
    const sessionReq = sessions.sessionRequirement();
    const ep = endpoint(
      {
        auth: { requires: [sessionReq] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/immutable",
      },
      async (): Promise<Response> => Response.redirect("http://localhost/next", 302),
    );
    const created = await sessions.createSession({ userId: "a" });
    const res = await createDispatcher(
      [entryOf(ep)],
      null,
    )(requestWithCookie(cookiePair(created.setCookie), "/immutable"));
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const request = new Request("http://localhost/");
    queueResponseSetCookie(request, "a=1; Path=/");
    const immutable = Response.redirect("http://localhost/next", 302);
    const applied = applyQueuedSetCookies(request, immutable);
    expect(applied.headers.getSetCookie()).toEqual(["a=1; Path=/"]);
    expect(applied.headers.get("location")).toBe("http://localhost/next");
  });
});

describe("security hardening coverage continued", () => {
  it("rejects control characters in params and recognizes union array fields", () => {
    const badParam = `a${String.fromCodePoint(1)}b`;
    const paramResult = matchSegments([{ kind: "param", name: "id" }], [badParam]);
    expect(paramResult).toBeNull();
    const badRest = `b${String.fromCodePoint(2)}`;
    const restResult = matchSegments([{ kind: "rest", name: "path" }], ["a", badRest]);
    expect(restResult).toBeNull();
    const tagArray = v.array(v.string());
    const tagUnion = v.union([tagArray, v.string()]);
    const schema = v.object({ tags: tagUnion });
    const keys = arrayFieldKeys(schema);
    const expected = new Set(["tags"]);
    expect(keys).toEqual(expected);
  });

  it("masks sensitive hook snapshot data", () => {
    const snapshot = requestSnapshot({
      headers: new Headers({ authorization: "Bearer secret", "x-api-key": "key" }),
      method: "GET",
      url: "http://user:pass@localhost/path?token=abc&ok=1",
    } as Request);
    expect(snapshot.url).toContain("token=%5Bredacted%5D");
    expect(snapshot.url).not.toContain("pass");
    expect(snapshot.headers.get("authorization")).toBe("[redacted]");
    expect(snapshot.headers.get("x-api-key")).toBe("[redacted]");
    const broken = requestSnapshot({
      headers: new Headers(),
      method: "GET",
      url: "not a url",
    } as Request);
    expect(broken.url).toBe("not a url");
  });

  it("caps validation issues", () => {
    const shape: Record<string, ReturnType<typeof v.string>> = {};
    const value: Record<string, number> = {};
    for (let i = 0; i < 120; i += 1) {
      shape[`f${i}`] = v.string();
      value[`f${i}`] = i;
    }
    const result = v.object(shape).run(value);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(100);
    }
  });

  it("skips hidden and symlinked endpoint files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kamski-discovery-"));
    try {
      const endpoints = join(dir, "endpoints");
      await mkdir(join(endpoints, ".hidden"), { recursive: true });
      await writeFile(join(endpoints, ".hidden.ts"), "export default 1;\n");
      await writeFile(join(dir, "outside.ts"), "export default 1;\n");
      await symlink(join(dir, "outside.ts"), join(endpoints, "linked.ts"));
      await expect(discoverEndpoints(endpoints)).resolves.toEqual([]);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

  it("validates node connection limits and destroys broken streams", async () => {
    await expect(
      listen(async () => new Response("ok"), { maxConnections: 0, port: 0 }),
    ).rejects.toThrow("positive integer");
    const server = await listen(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("partial"));
              setTimeout(() => {
                controller.error(new Error("boom"));
              }, 10);
            },
          }),
        ),
      { maxConnections: 2, port: 0 },
    );
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      await expect(response.text()).rejects.toThrow();
    } finally {
      await server.close();
    }
  });
});

describe("security hardening coverage branches", () => {
  it("validates session manager options and CSRF origin checks", async () => {
    expect(() => manager({ ttlSeconds: 0 })).toThrow("ttlSeconds");
    expect(() => manager({ cookieName: "bad name" })).toThrow("cookie names");
    expect(() => manager({ cookieName: "same", csrfCookieName: "same" })).toThrow("must differ");
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const sessionReq = sessions.sessionRequirement();
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const pair = cookiePair(created.setCookie);
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (session.ok) {
      const cross = new Request("http://localhost/", {
        headers: { cookie: pair, "sec-fetch-site": "cross-site" },
        method: "POST",
      });
      const result = await csrfReq.resolve(cross, null, [session.value]);
      expect(result.ok).toBe(false);
    }
    await sessions.updateSession("0.00000000-0000-4000-8000-000000000000", { userId: "b" });
  });

  it("does not renew a session deleted during sliding renewal", async () => {
    const inner = createMemorySessionStore<{ userId: string }>();
    let gets = 0;
    const sessions = manager({
      slidingExpiration: { renewWithinSeconds: 3599 },
      store: {
        delete: async (id) => inner.delete(id),
        get: async (id) => {
          gets += 1;
          if (gets === 1) {
            const entry = await inner.get(id);
            return entry === undefined
              ? undefined
              : { data: entry.data, expiresAt: Date.now() + 1000 };
          }
          return undefined;
        },
        set: async (id, data, options) => inner.set(id, data, options),
      },
      ttlSeconds: 3600,
    });
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    expect(await readWithPair(sessions, pair)).toBeNull();
  });

  it("rejects raw outputs with plain values or mismatched types", async () => {
    const plain = endpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/plain" },
      async () => "hello" as unknown as Response,
    );
    const wrong = endpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/wrong" },
      async () => new Response("<p>x</p>", { headers: { "content-type": "text/html" } }),
    );
    const dispatch = createDispatcher([entryOf(plain), entryOf(wrong)], null);
    expect((await dispatch(new Request("http://localhost/plain"))).status).toBe(500);
    expect((await dispatch(new Request("http://localhost/wrong"))).status).toBe(500);
  });

  it("handles node request targets, backpressure, and close", async () => {
    await expect(
      toFetchRequest({ headers: {}, method: "GET", url: "http://evil.example/" } as never),
    ).rejects.toThrow("origin-form");
    let writes = 0;
    const listeners = new Map<string, () => void>();
    const res = {
      end: () => {},
      once: (name: string, listener: () => void) => {
        listeners.set(name, listener);
      },
      removeListener: (name: string) => {
        listeners.delete(name);
      },
      setHeader: () => {},
      statusCode: 0,
      writableEnded: false,
      write: () => {
        writes += 1;
        setTimeout(() => listeners.get("drain")?.(), 1);
        return false;
      },
    };
    await sendFetchResponse(
      { method: "GET" } as never,
      res as never,
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("x"));
            controller.close();
          },
        }),
      ),
    );
    expect(writes).toBe(1);
  });
});

describe("security hardening coverage raw and node headers", () => {
  it("rejects raw responses without a content type", async () => {
    const ep = endpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/no-type" },
      async () => new Response(null),
    );
    const dispatch = createDispatcher([entryOf(ep)], null);
    expect((await dispatch(new Request("http://localhost/no-type"))).status).toBe(500);
  });

  it("joins node array headers and strips hop-by-hop response headers", async () => {
    const request = await toFetchRequest({
      headers: { cookie: ["a=1", "b=2"], "x-list": ["one", "two"], "x-none": undefined },
      method: "GET",
      resume: () => {},
      url: "/x",
    } as never);
    expect(request.headers.get("cookie")).toBe("a=1; b=2");
    expect(request.headers.get("x-list")).toBe("one, two");
    const seen = new Map<string>();
    const res = {
      end: () => {},
      once: () => {},
      removeListener: () => {},
      setHeader: (name: string, value: unknown) => {
        seen.set(name, value);
      },
      statusCode: 0,
      writableEnded: false,
      write: () => true,
    };
    const response = new Response("ok", {
      headers: { connection: "close", "set-cookie": "a=1; Path=/", "x-ok": "yes" },
    });
    await sendFetchResponse({ method: "GET" } as never, res as never, response);
    expect(seen.has("connection")).toBe(false);
    expect(seen.get("x-ok")).toBe("yes");
    expect(seen.has("set-cookie")).toBe(true);
  });
});
