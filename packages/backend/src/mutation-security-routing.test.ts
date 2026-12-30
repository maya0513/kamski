import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, defineRequirement } from "./index.ts";
import { v } from "@kamski-js/validation";
import {
  applyQueuedSetCookies,
  arrayFieldKeys,
  matchSegments,
  queueResponseSetCookie,
} from "@kamski-js/core/internal";

import { entryOf } from "./dispatch.test-helpers.ts";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

describe("mutation security routing session validation", () => {
  it("rejects DEL and recognizes rest and union arrays exactly", () => {
    const del = `a${String.fromCodePoint(127)}b`;
    expect(matchSegments([{ kind: "param", name: "id" }], [del])).toBeNull();
    expect(matchSegments([{ kind: "rest", name: "path" }], ["a", "b", "c"])).toEqual({
      path: ["a", "b", "c"],
    });
    const tagArray = v.array(v.string());
    const schema = v.object({
      plain: v.string(),
      tags: v.union([v.string(), tagArray]),
    });
    expect(arrayFieldKeys(schema)).toEqual(new Set(["tags"]));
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
    expect(() => v.string({ minLength: -1 })).toThrow(
      "v.string minLength must be a non-negative integer",
    );
    expect(() => v.string({ maxLength: -1 })).toThrow("maxLength must be a non-negative integer");
    expect(() => v.string({ maxLength: 1, minLength: 2 })).toThrow(
      "v.string minLength must not exceed maxLength",
    );
    expect(() => v.number({ max: 1, min: 1 })).not.toThrow();
    expect(() => v.number({ min: Number.POSITIVE_INFINITY })).toThrow(
      "v.number min must be finite",
    );
    expect(() => v.number({ max: Number.NaN })).toThrow("max must be finite");
    expect(() => v.number({ max: 1, min: 2 })).toThrow("v.number min must not exceed max");
    expect(() => v.literal(Number.POSITIVE_INFINITY)).toThrow("v.literal number must be finite");
    expect(() => v.file({ maxSize: 0 })).not.toThrow();
    expect(() => v.file({ maxSize: -1 })).toThrow("v.file maxSize must be a non-negative integer");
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
    expect(() => v.object(custom)).toThrow("v.object shape must be a plain object");
  });
});

describe("mutation security exact branches", () => {
  it("preserves preset security headers", async () => {
    const sessions = manager();
    const ep = defineEndpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/preset",
        responseHeaders: { "cache-control": "Caching policy." },
      },
      async () => Response.json({ ok: true }, { headers: { "cache-control": "private" } }),
    );
    const created = await sessions.createSession({ userId: "a" });
    const response = await createDispatcher(
      [entryOf(ep)],
      null,
    )(requestWithCookie(cookiePair(created.setCookie), "/preset"));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private");
  });

  it("clones dispatch and queued responses preserving existing cookies", async () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/clone" },
      async () => {
        const response = Response.json(
          { ok: true },
          {
            headers: [
              ["set-cookie", "a=1; Path=/"],
              ["set-cookie", "b=2; Path=/"],
            ],
          },
        );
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
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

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
    const other = defineRequirement("other", async () => ({ ok: true as const, value: true }));
    expect(() =>
      defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement(), other] },
          invalidates: [],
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
    ).toEqual({ path: ["b", "c"] });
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
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/clone2" },
      async () => {
        const response = Response.json(
          { ok: true },
          {
            headers: [
              ["set-cookie", "a=1; Path=/"],
              ["set-cookie", "b=2; Path=/"],
            ],
          },
        );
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
    ).toEqual({ path: ["b"] });
  });
});

describe("mutation dispatch clone preset", () => {
  it("preserves declared cache header in clone path", async () => {
    const sessions = manager();
    const ep = defineEndpoint(
      {
        auth: { requires: [sessions.sessionRequirement()] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/clone3",
        responseHeaders: { "cache-control": "Caching policy." },
      },
      async () => {
        const response = Response.json({ ok: true }, { headers: { "cache-control": "private" } });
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
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private");
  });
});
