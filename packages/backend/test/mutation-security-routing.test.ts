import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemorySessionStore,
  endpoint,
  parseCookies,
  requirement,
  v,
} from "../src/index.ts";
import { applyQueuedSetCookies, queueResponseSetCookie } from "../src/endpoints/queued-cookies.ts";
import { arrayFieldKeys, matchSegments } from "../src/routing/match.ts";
import {
  cookieValue,
  createSigner,
  createVerifiedSessionId,
  SIGNATURE_LENGTH,
  timingSafeEqual,
} from "../src/session-cookies.ts";
import { entryOf } from "./dispatch-helpers.ts";
import { cookiePair, manager, requestWithCookie } from "./session-helpers.ts";

function fakeSignature(id: string): string {
  return `sig:session:${id}`.padEnd(43, "x").slice(0, 43);
}

describe("mutation security routing session validation", () => {
  it("rejects DEL and recognizes rest and union arrays exactly", () => {
    const del = `a${String.fromCodePoint(127)}b`;
    expect(matchSegments([{ kind: "param", name: "id" }], [del])).toBeNull();
    expect(matchSegments([{ kind: "rest", name: "path" }], ["a", "b", "c"])).toEqual({
      path: "a/b/c",
    });
    const tagArray = v.array(v.string());
    const schema = v.object({
      plain: v.string(),
      tags: v.union([v.string(), tagArray]),
    });
    expect(arrayFieldKeys(schema)).toEqual(new Set(["tags"]));
  });

  it("fails closed on duplicate sentinel-like cookie names", () => {
    const request = new Request("http://localhost/", {
      headers: { cookie: "a=1; a=2; b=3" },
    });
    const cookies = parseCookies(request);
    expect(cookies.has("a")).toBe(false);
    expect(cookies.get("b")).toBe("3");
    expect([...cookies.keys()]).not.toContain("Stryker was here!");
  });

  it("rejects prefixed and suffixed session ids even with matching signatures", async () => {
    const uuid = "00000000-0000-4000-8000-000000000000";
    const verify = createVerifiedSessionId("sid", [
      async (payload) => `sig:${payload}`.padEnd(43, "x").slice(0, 43),
    ]);
    const good = new Request("http://localhost/", {
      headers: { cookie: `sid=${uuid}.${fakeSignature(uuid)}` },
    });
    expect(await verify(good)).toBe(uuid);
    const results = await Promise.all(
      [`x${uuid}`, `${uuid}x`, `1x.${uuid}`].map(async (id) =>
        verify(
          new Request("http://localhost/", {
            headers: { cookie: `sid=${id}.${fakeSignature(id)}` },
          }),
        ),
      ),
    );
    expect(results).toEqual([null, null, null]);
  });

  it("keeps signatures at the fixed length timingSafeEqual compares", async () => {
    const sign = createSigner("mutation-secret-mutation-secret-mutation-secret");
    const signature = await sign("session:abc");
    expect(signature).toHaveLength(SIGNATURE_LENGTH);
    expect(SIGNATURE_LENGTH).toBe(43);
    expect(timingSafeEqual(signature, signature)).toBe(true);
    expect(timingSafeEqual(signature.slice(0, 42), signature)).toBe(false);
    expect(timingSafeEqual(`${signature}x`, signature)).toBe(false);
    expect(timingSafeEqual("A".repeat(43), signature)).toBe(false);
    expect(timingSafeEqual("", signature)).toBe(false);
  });

  it("reads a single cookie without losing duplicate or empty semantics", () => {
    const request = new Request("http://localhost/", {
      headers: { cookie: "a=1; empty=; broken; b = two ; dup=1; dup=; c=x=y" },
    });
    expect(cookieValue(request, "a")).toBe("1");
    expect(cookieValue(request, "empty")).toBe("");
    expect(cookieValue(request, "b")).toBe("two");
    expect(cookieValue(request, "dup")).toBeUndefined();
    expect(cookieValue(request, "missing")).toBeUndefined();
    expect(cookieValue(new Request("http://localhost/"), "a")).toBeUndefined();
  });

  it("rejects cross-site csrf with exact error body", async () => {
    const sessions = manager();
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
    const result = await csrfReq.resolve(
      new Request("http://localhost/", {
        headers: { cookie: pair, "sec-fetch-site": "cross-site", "x-csrf-token": token },
        method: "POST",
      }),
      null,
      [session.value],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(403);
      expect(await result.response.json()).toEqual({ error: "csrf_failed" });
    }
  });

  it("waits for old session deletion during rotation", async () => {
    const store = createMemorySessionStore<{ userId: string }>();
    const originalDelete = store.delete.bind(store);
    let deleted = false;
    store.delete = async (id) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      await originalDelete(id);
      deleted = true;
    };
    const sessions = manager({ store });
    const created = await sessions.createSession({ userId: "a" });
    await sessions.rotateSession(requestWithCookie(cookiePair(created.setCookie)), {
      userId: "b",
    });
    expect(deleted).toBe(true);
    expect(await store.get(created.session.id)).toBeUndefined();
  });

  it("does not resurrect expired or missing sessions on update", async () => {
    const store = createMemorySessionStore<{ userId: string }>();
    const sessions = manager({ store });
    await sessions.updateSession("missing", { userId: "x" });
    expect(await store.get("missing")).toBeUndefined();
    await store.set("expired", { userId: "a" }, { ttlSeconds: -1 });
    await sessions.updateSession("expired", { userId: "b" });
    expect(await store.get("expired")).toBeUndefined();
  });
});

describe("mutation security validation", () => {
  it("caps array and object issues at exactly one hundred", () => {
    const arrayResult = v.array(v.string()).run(Array.from({ length: 150 }, (_, i) => i));
    expect(arrayResult.ok).toBe(false);
    if (!arrayResult.ok) {
      expect(arrayResult.issues).toHaveLength(100);
      expect(arrayResult.issues[99]?.path).toEqual([99]);
    }
    const shape: Record<string, ReturnType<typeof v.string>> = {};
    const value: Record<string, number> = {};
    for (let i = 0; i < 150; i += 1) {
      shape[`f${i}`] = v.string();
      value[`f${i}`] = i;
    }
    const objectResult = v.object(shape).run(value);
    expect(objectResult.ok).toBe(false);
    if (!objectResult.ok) {
      expect(objectResult.issues).toHaveLength(100);
    }
  });

  it("validates schema option boundaries and messages exactly", () => {
    expect(() => v.string({ minLength: 0, maxLength: 0 })).not.toThrow();
    expect(() => v.string({ minLength: -1 })).toThrow("minLength must be a non-negative integer");
    expect(() => v.string({ maxLength: -1 })).toThrow("maxLength must be a non-negative integer");
    expect(() => v.string({ maxLength: 1, minLength: 2 })).toThrow(
      "minLength must not exceed maxLength",
    );
    expect(() => v.number({ max: 1, min: 1 })).not.toThrow();
    expect(() => v.number({ min: Number.POSITIVE_INFINITY })).toThrow("min must be finite");
    expect(() => v.number({ max: Number.NaN })).toThrow("max must be finite");
    expect(() => v.number({ max: 1, min: 2 })).toThrow("min must not exceed max");
    expect(() => v.literal(Number.POSITIVE_INFINITY)).toThrow("literal number must be finite");
    expect(() => v.file({ maxSize: 0 })).not.toThrow();
    expect(() => v.file({ maxSize: -1 })).toThrow("maxSize must be a non-negative integer");
  });

  it("accepts null-prototype shapes and preserves output descriptors", () => {
    const shape = Object.assign(Object.create(null) as { name: ReturnType<typeof v.string> }, {
      name: v.string(),
    });
    const schema = v.object(shape);
    const result = schema.run({ name: "a" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.getOwnPropertyDescriptor(result.value, "name")).toMatchObject({
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
    const custom = Object.assign(Object.create({}), { name: v.string() });
    expect(() => v.object(custom)).toThrow("object schema shape must not set a custom prototype");
  });
});

describe("mutation security exact branches", () => {
  it("preserves preset security headers", async () => {
    const sessions = manager();
    const ep = endpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/preset",
      },
      async () =>
        Response.json(
          { ok: true },
          { headers: { "cache-control": "private", "x-content-type-options": "custom" } },
        ),
    );
    const created = await sessions.createSession({ userId: "a" });
    const response = await createDispatcher(
      [entryOf(ep)],
      null,
    )(requestWithCookie(cookiePair(created.setCookie), "/preset"));
    expect(response.headers.get("x-content-type-options")).toBe("custom");
    expect(response.headers.get("cache-control")).toBe("private");
  });

  it("clones dispatch and queued responses preserving existing cookies", async () => {
    const ep = endpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/clone" },
      async () => {
        const response = new Response("ok", {
          headers: [
            ["set-cookie", "a=1; Path=/"],
            ["set-cookie", "b=2; Path=/"],
            ["x-content-type-options", "custom"],
          ],
        });
        response.headers.set = () => {
          throw new TypeError("immutable");
        };
        response.headers.append = () => {
          throw new TypeError("immutable");
        };
        return response;
      },
    );
    const request = new Request("http://localhost/clone");
    queueResponseSetCookie(request, "c=3; Path=/");
    const response = await createDispatcher([entryOf(ep)], null)(request);
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/", "c=3; Path=/"]);
    expect(response.headers.get("x-content-type-options")).toBe("custom");

    const queuedRequest = new Request("http://localhost/");
    queueResponseSetCookie(queuedRequest, "c=3; Path=/");
    const queuedResponse = new Response("ok", {
      headers: [
        ["set-cookie", "a=1; Path=/"],
        ["set-cookie", "b=2; Path=/"],
      ],
    });
    queuedResponse.headers.append = () => {
      throw new TypeError("immutable");
    };
    const applied = applyQueuedSetCookies(queuedRequest, queuedResponse);
    expect(applied.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/", "c=3; Path=/"]);
  });

  it("requires csrf when any session requirement is present", () => {
    const sessions = manager();
    const other = requirement("other", async () => ({ ok: true as const, value: true }));
    expect(() =>
      endpoint(
        {
          auth: { requires: [sessions.sessionRequirement(), other] },
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/mixed",
        },
        async () => ({ ok: true }),
      ),
    ).toThrow("without a CSRF requirement");
  });

  it("matches rest after static segments and non-array unions", () => {
    expect(
      matchSegments(
        [
          { kind: "static", value: "a" },
          { kind: "rest", name: "path" },
        ],
        ["a", "b", "c"],
      ),
    ).toEqual({ path: "b/c" });
    const tagArray = v.array(v.string());
    const schema = v.object({
      choice: v.union([v.string(), v.number()]),
      tags: v.union([v.string(), tagArray]),
    });
    expect(arrayFieldKeys(schema)).toEqual(new Set(["tags"]));
  });
});

describe("mutation dispatch clone without preset headers", () => {
  it("clones when security header setting throws", async () => {
    const ep = endpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/clone2" },
      async () => {
        const response = new Response("ok", {
          headers: [
            ["set-cookie", "a=1; Path=/"],
            ["set-cookie", "b=2; Path=/"],
          ],
        });
        response.headers.set = () => {
          throw new TypeError("immutable");
        };
        return response;
      },
    );
    const request = new Request("http://localhost/clone2");
    queueResponseSetCookie(request, "c=3; Path=/");
    const response = await createDispatcher([entryOf(ep)], null)(request);
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/", "c=3; Path=/"]);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("does not recheck static prefix controls for rest segments", () => {
    const prefix = `a${String.fromCodePoint(1)}`;
    expect(
      matchSegments(
        [
          { kind: "static", value: prefix },
          { kind: "rest", name: "path" },
        ],
        [prefix, "b"],
      ),
    ).toEqual({ path: "b" });
  });
});

describe("mutation dispatch clone preset", () => {
  it("preserves preset nosniff header in clone path", async () => {
    const sessions = manager();
    const ep = endpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/clone3",
      },
      async () => {
        const response = Response.json(
          { ok: true },
          { headers: { "x-content-type-options": "custom" } },
        );
        response.headers.set = () => {
          throw new TypeError("immutable");
        };
        return response;
      },
    );
    const created = await sessions.createSession({ userId: "a" });
    const response = await createDispatcher(
      [entryOf(ep)],
      null,
    )(requestWithCookie(cookiePair(created.setCookie), "/clone3"));
    expect(response.headers.get("x-content-type-options")).toBe("custom");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
