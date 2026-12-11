import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  isNotFoundResult,
  isPropsObject,
  isRedirectResult,
  normalizePageCache,
  notFound,
  redirect,
  requireSession,
  resolveLoadOutcome,
  type LoadContext,
  type LoadFunction,
  type LoadProps,
  type PageCacheDeclaration,
  type SessionReader,
} from "../src/routing/load.ts";

describe("requireSession", () => {
  const request = new Request("http://localhost/account");

  it("returns the session when the reader finds one", async () => {
    const reader: SessionReader<{ name: string }> = {
      readSession: async () => {
        await Promise.resolve();
        return { data: { name: "rin" }, id: "s1" };
      },
    };
    const result = await requireSession(reader, request, "/login");
    expect(result).toEqual({ ok: true, session: { data: { name: "rin" }, id: "s1" } });
  });

  it("returns a redirect result for load to return when there is no session", async () => {
    const reader: SessionReader<{ name: string }> = {
      readSession: async () => {
        await Promise.resolve();
        return null;
      },
    };
    const result = await requireSession(reader, request, "/login");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(isRedirectResult(result.redirect)).toBe(true);
      expect(result.redirect.url).toBe("/login");
      expect(result.redirect.status).toBe(302);
      expect(resolveLoadOutcome("/account", result.redirect)).toEqual({
        kind: "redirect",
        status: 302,
        url: "/login",
      });
    }
  });

  it("passes the request it was given to the reader", async () => {
    let seen: Request | null = null;
    const reader: SessionReader<unknown> = {
      readSession: async (given: Request) => {
        await Promise.resolve();
        seen = given;
        return null;
      },
    };
    await requireSession(reader, request, "/login");
    expect(seen).toBe(request);
  });
});

describe("redirect and notFound results", () => {
  it("builds a redirect result with a default 302 status", () => {
    const result = redirect("/login");
    expect(result.url).toBe("/login");
    expect(result.status).toBe(302);
    expect(isRedirectResult(result)).toBe(true);
    expect(isNotFoundResult(result)).toBe(false);
  });

  it("accepts an explicit 3xx status", () => {
    expect(redirect("/moved", 308).status).toBe(308);
    expect(redirect("/moved", 300).status).toBe(300);
    expect(redirect("/moved", 399).status).toBe(399);
  });

  it("rejects an empty url and non-3xx or non-integer statuses", () => {
    expect(() => redirect("")).toThrow(new TypeError("redirect url must not be empty"));
    expect(() => redirect("/x", 200)).toThrow("redirect status must be a 3xx integer: 200");
    expect(() => redirect("/x", 404)).toThrow("redirect status must be a 3xx integer: 404");
    expect(() => redirect("/x", 302.5)).toThrow("redirect status must be a 3xx integer: 302.5");
  });

  it("builds a notFound result", () => {
    const result = notFound();
    expect(isNotFoundResult(result)).toBe(true);
    expect(isRedirectResult(result)).toBe(false);
  });

  it("does not mistake plain values for special results", () => {
    expect(isRedirectResult(null)).toBe(false);
    expect(isRedirectResult("redirect")).toBe(false);
    expect(isRedirectResult({})).toBe(false);
    expect(isNotFoundResult(undefined)).toBe(false);
    expect(isNotFoundResult({ kamskiLoadResult: "other" })).toBe(false);
  });
});

describe("isPropsObject", () => {
  it("accepts plain objects and rejects null, arrays and scalars", () => {
    expect(isPropsObject({})).toBe(true);
    expect(isPropsObject({ a: 1 })).toBe(true);
    expect(isPropsObject(null)).toBe(false);
    expect(isPropsObject([])).toBe(false);
    expect(isPropsObject("x")).toBe(false);
    expect(isPropsObject(42)).toBe(false);
    expect(isPropsObject(undefined)).toBe(false);
  });
});

describe("resolveLoadOutcome", () => {
  it("passes a plain props object through", () => {
    expect(resolveLoadOutcome("/p", { a: 1 })).toEqual({ kind: "props", props: { a: 1 } });
    expect(resolveLoadOutcome("/p", {})).toEqual({ kind: "props", props: {} });
  });

  it("classifies redirect and notFound results", () => {
    expect(resolveLoadOutcome("/p", redirect("/login", 301))).toEqual({
      kind: "redirect",
      status: 301,
      url: "/login",
    });
    expect(resolveLoadOutcome("/p", notFound())).toEqual({ kind: "notfound" });
  });

  it("rejects non-object results", () => {
    for (const value of [null, undefined, 42, "text", [1, 2]]) {
      expect(() => resolveLoadOutcome("/p", value)).toThrow(
        new TypeError("load for /p must return a props object, redirect(), or notFound()"),
      );
    }
  });

  it("rejects the reserved keys params, request and kamskiLoadResult in props", () => {
    const message =
      'load for /p must not return the reserved keys "params", "request", or "kamskiLoadResult" in props';
    expect(() => resolveLoadOutcome("/p", { params: {} })).toThrow(message);
    expect(() => resolveLoadOutcome("/p", { request: null })).toThrow(message);
    expect(() => resolveLoadOutcome("/p", { kamskiLoadResult: "props" })).toThrow(message);
  });
});

const propsLoad = async (): Promise<{ name: string; count: number }> => {
  await Promise.resolve();
  return { count: 1, name: "Ada" };
};

const branchLoad = ():
  | { name: string }
  | ReturnType<typeof redirect>
  | ReturnType<typeof notFound> => ({ name: "Ada" });

const syncLoad = (): { ok: boolean } => ({ ok: true });

describe("LoadProps", () => {
  it("derives the props type from a load that always returns props", () => {
    expectTypeOf<LoadProps<typeof propsLoad>>().toEqualTypeOf<{ name: string; count: number }>();
  });

  it("excludes the redirect and notFound results from the union", () => {
    expectTypeOf<LoadProps<typeof branchLoad>>().toEqualTypeOf<{ name: string }>();
  });

  it("works with a synchronous load and stays assignable to LoadFunction", () => {
    const asLoadFunction: LoadFunction = syncLoad;
    expectTypeOf<LoadProps<typeof syncLoad>>().toEqualTypeOf<{ ok: boolean }>();
    expect(asLoadFunction).toBe(syncLoad);
  });
});

interface AppCtx {
  tenant: string;
}

const typedCtxLoad = async ({ ctx }: LoadContext<AppCtx>): Promise<{ tenant: string }> => {
  await Promise.resolve();
  return { tenant: ctx.tenant };
};

describe("load ctx typing", () => {
  it("exposes ctx under the declared type and keeps LoadProps working", async () => {
    expectTypeOf(typedCtxLoad).parameter(0).toEqualTypeOf<LoadContext<AppCtx>>();
    expectTypeOf<LoadProps<typeof typedCtxLoad>>().toEqualTypeOf<{ tenant: string }>();
    const outcome = resolveLoadOutcome(
      "/typed",
      await typedCtxLoad({
        ctx: { tenant: "acme" },
        params: {},
        request: new Request("http://localhost/typed"),
      }),
    );
    expect(outcome).toEqual({ kind: "props", props: { tenant: "acme" } });
  });

  it("keeps the untyped form as ctx: unknown", () => {
    expectTypeOf<LoadContext["ctx"]>().toEqualTypeOf<unknown>();
    expectTypeOf<LoadFunction>().parameter(0).toEqualTypeOf<LoadContext>();
  });
});

describe("normalizePageCache", () => {
  it("converts a valid declaration to milliseconds and copies the tags", () => {
    const tags = ["numbers"];
    const normalized = normalizePageCache("/cached", { tags, ttlSeconds: 60 });
    expect(normalized).toEqual({ tags: ["numbers"], ttlMs: 60_000 });
    expect(normalized.tags).not.toBe(tags);
    expect(normalizePageCache("/cached", { ttlSeconds: 0.5 })).toEqual({ tags: [], ttlMs: 500 });
  });

  it("rejects a non-positive or non-finite ttlSeconds", () => {
    for (const ttlSeconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "60"]) {
      const declaration = { ttlSeconds } as unknown as PageCacheDeclaration;
      expect(() => normalizePageCache("/cached", declaration)).toThrow(
        new TypeError("cache for /cached must declare a positive finite ttlSeconds"),
      );
    }
  });

  it("rejects tags that are not an array of non-empty strings", () => {
    const notArray = { tags: "numbers", ttlSeconds: 60 } as unknown as PageCacheDeclaration;
    expect(() => normalizePageCache("/cached", notArray)).toThrow(
      new TypeError("cache for /cached must declare tags as an array of strings"),
    );
    for (const tags of [[""], [42], [null]]) {
      const declaration = { tags, ttlSeconds: 60 } as unknown as PageCacheDeclaration;
      expect(() => normalizePageCache("/cached", declaration)).toThrow(
        new TypeError("cache for /cached must use non-empty string tags"),
      );
    }
  });
});
