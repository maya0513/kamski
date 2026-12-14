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
  withCacheTags,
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

  it("accepts an explicit redirect status", () => {
    expect(redirect("/moved", 308).status).toBe(308);
    expect(redirect("/moved", 301).status).toBe(301);
  });

  it("rejects an empty url and non-redirect statuses", () => {
    expect(() => redirect("")).toThrow(TypeError);
    expect(() => redirect("/x", 200)).toThrow(TypeError);
    expect(() => redirect("/x", 300)).toThrow(TypeError);
    expect(() => redirect("/x", 302.5)).toThrow(TypeError);
    expect(isRedirectResult({ kamskiLoadResult: "redirect", status: 302, url: "/x" })).toBe(false);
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
    expect(resolveLoadOutcome("/p", { a: 1 })).toEqual({
      cacheTags: [],
      kind: "props",
      props: { a: 1 },
    });
    expect(resolveLoadOutcome("/p", {})).toEqual({ cacheTags: [], kind: "props", props: {} });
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
        new TypeError(
          "load for /p must return a props object, redirect(), notFound(), or withCacheTags()",
        ),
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

interface InterfaceProps {
  name: string;
  count: number;
}

const interfaceLoad = async (): Promise<InterfaceProps> => {
  await Promise.resolve();
  return { count: 2, name: "Rin" };
};

const interfaceBranchLoad = (): InterfaceProps | ReturnType<typeof redirect> => ({
  count: 3,
  name: "Sora",
});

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

  it("accepts props declared with an interface", async () => {
    const asLoadFunction: LoadFunction = interfaceLoad;
    const branchAsLoadFunction: LoadFunction = interfaceBranchLoad;
    expectTypeOf<LoadProps<typeof interfaceLoad>>().toEqualTypeOf<InterfaceProps>();
    expectTypeOf<LoadProps<typeof interfaceBranchLoad>>().toEqualTypeOf<InterfaceProps>();
    expect(await asLoadFunction({} as LoadContext)).toEqual({ count: 2, name: "Rin" });
    expect(branchAsLoadFunction).toBe(interfaceBranchLoad);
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
        locale: "en",
        params: {},
        request: new Request("http://localhost/typed"),
      }),
    );
    expect(outcome).toEqual({ cacheTags: [], kind: "props", props: { tenant: "acme" } });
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
    expect(normalized).toEqual({
      tags: ["numbers"],
      ttlMs: 60_000,
      varyHeaders: [],
      varyQuery: [],
    });
    expect(normalized.tags).not.toBe(tags);
    expect(normalizePageCache("/cached", { ttlSeconds: 0.5 })).toEqual({
      tags: [],
      ttlMs: 500,
      varyHeaders: [],
      varyQuery: [],
    });
  });

  it("rejects a non-positive or non-finite ttlSeconds", () => {
    for (const ttlSeconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "60"]) {
      const declaration = { ttlSeconds } as unknown as PageCacheDeclaration;
      expect(() => normalizePageCache("/cached", declaration)).toThrow(
        new TypeError(
          "cache for /cached must declare a positive finite ttlSeconds of at most 30 days",
        ),
      );
    }
  });

  it("normalizes declared vary dimensions and refuses credential headers", () => {
    expect(
      normalizePageCache("/search", {
        ttlSeconds: 60,
        varyHeaders: ["Accept-Language", "accept-language"],
        varyQuery: ["q", "q"],
      }),
    ).toEqual({
      tags: [],
      ttlMs: 60_000,
      varyHeaders: ["accept-language"],
      varyQuery: ["q"],
    });
    for (const declaration of [
      { ttlSeconds: 60, varyQuery: "q" },
      { ttlSeconds: 60, varyHeaders: "x-lang" },
    ]) {
      expect(() =>
        normalizePageCache("/search", declaration as unknown as PageCacheDeclaration),
      ).toThrow(TypeError);
    }
    for (const varyQuery of [[""], [42]]) {
      expect(() =>
        normalizePageCache("/search", {
          ttlSeconds: 60,
          varyQuery,
        } as unknown as PageCacheDeclaration),
      ).toThrow(TypeError);
    }
    for (const varyHeaders of [["cookie"], ["Authorization"]]) {
      expect(() => normalizePageCache("/search", { ttlSeconds: 60, varyHeaders })).toThrow(
        /must not vary on/u,
      );
    }
  });

  it("caps vary dimensions at 32 entries and dedupes tags", () => {
    const many = Array.from({ length: 33 }, (_, i) => `v${i}`);
    expect(() => normalizePageCache("/search", { ttlSeconds: 60, varyQuery: many })).toThrow(
      "at most 32 varyQuery entries",
    );
    expect(() => normalizePageCache("/search", { ttlSeconds: 60, varyHeaders: many })).toThrow(
      "at most 32 varyHeaders entries",
    );
    expect(
      normalizePageCache("/cached", { tags: ["a", "a", "b", "a"], ttlSeconds: 60 }).tags,
    ).toEqual(["a", "b"]);
  });

  it("rejects tags that are not an array of non-empty strings", () => {
    const notArray = { tags: "numbers", ttlSeconds: 60 } as unknown as PageCacheDeclaration;
    expect(() => normalizePageCache("/cached", notArray)).toThrow(
      new TypeError("cache for /cached must declare tags as an array of strings"),
    );
    for (const tags of [[""], [42], [null]]) {
      const declaration = { tags, ttlSeconds: 60 } as unknown as PageCacheDeclaration;
      expect(() => normalizePageCache("/cached", declaration)).toThrow(
        new TypeError("cache for /cached must use non-empty string tags of at most 128 characters"),
      );
    }
  });
});

describe("withCacheTags", () => {
  it("carries dynamic tags beside the props", () => {
    expect(
      resolveLoadOutcome(
        "/books/[slug]",
        withCacheTags({ title: "Dune" }, ["book:dune", "book:dune"]),
      ),
    ).toEqual({
      cacheTags: ["book:dune"],
      kind: "props",
      props: { title: "Dune" },
    });
  });

  it("validates dynamic tags like declared tags", () => {
    expect(() => resolveLoadOutcome("/p", withCacheTags({}, [""]))).toThrow(
      "must use non-empty string tags",
    );
    expect(() =>
      resolveLoadOutcome(
        "/p",
        withCacheTags(
          {},
          Array.from({ length: 33 }, (_, i) => `t${i}`),
        ),
      ),
    ).toThrow("at most 32 tags");
  });

  it("rejects reserved keys inside tagged props", () => {
    expect(() => resolveLoadOutcome("/p", withCacheTags({ params: {} }, ["t"]))).toThrow(
      "reserved keys",
    );
  });

  it("derives LoadProps through the tagged result", () => {
    expectTypeOf<LoadProps<typeof taggedLoad>>().toEqualTypeOf<{ title: string }>();
    expectTypeOf<LoadProps<typeof branchTaggedLoad>>().toEqualTypeOf<{ title: string }>();
  });
});

function taggedLoad(): ReturnType<typeof withCacheTags<{ title: string }>> {
  return withCacheTags({ title: "Dune" }, ["book:dune"]);
}

function branchTaggedLoad():
  | ReturnType<typeof withCacheTags<{ title: string }>>
  | ReturnType<typeof notFound> {
  return withCacheTags({ title: "Dune" }, ["book:dune"]);
}
