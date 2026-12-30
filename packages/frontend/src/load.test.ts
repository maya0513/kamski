import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import {
  isNotFoundResult,
  isPropsObject,
  isRedirectResult,
  normalizePageCache,
  notFound,
  redirect,
  resolveClientLoadOutcome,
  resolveLoadOutcome,
  withCacheTags,
  type LoadContext,
  type LoadFunction,
  type LoadProps,
  type PageCacheDeclaration,
} from "./routing/load.ts";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";

const bookTag = defineCacheTag("book:{slug}");
const duneTag = bookTag.for({ slug: "dune" });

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
    expectPlainError(() => redirect(""));
    expectPlainError(() => redirect("/x", 200));
    expectPlainError(() => redirect("/x", 300));
    expectPlainError(() => redirect("/x", 302.5));
    expectTypeError(() => redirect(42 as never));
    expectTypeError(() => redirect("/x", "302" as never));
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

  it("rejects the reserved keys in props", () => {
    const message =
      'load for /p must not return the reserved keys "params", "request", "searchParams", or "kamskiLoadResult" in props';
    expect(() => resolveLoadOutcome("/p", { params: {} })).toThrow(message);
    expect(() => resolveLoadOutcome("/p", { request: null })).toThrow(message);
    expect(() => resolveLoadOutcome("/p", { searchParams: {} })).toThrow(message);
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

describe("resolveClientLoadOutcome", () => {
  it("accepts props, redirect and notFound", () => {
    expect(resolveClientLoadOutcome("/app", { a: 1 })).toEqual({ kind: "props", props: { a: 1 } });
    expect(resolveClientLoadOutcome("/app", redirect("/login"))).toEqual({
      kind: "redirect",
      url: "/login",
    });
    expect(resolveClientLoadOutcome("/app", notFound())).toEqual({ kind: "notfound" });
  });

  it("rejects cache tags and reserved prop keys", () => {
    expect(() =>
      resolveClientLoadOutcome("/app", withCacheTags({}, [defineCacheTag("items")])),
    ).toThrow("cache tags apply to server-rendered pages");
    expect(() => resolveClientLoadOutcome("/app", { params: {} })).toThrow("reserved key");
    expect(() => resolveClientLoadOutcome("/app", 42)).toThrow("must return a props object");
  });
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
        pathname: "/typed",
        request: new Request("http://localhost/typed"),
        searchParams: {},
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
    const tags = [defineCacheTag("numbers")];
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
    for (const ttlSeconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const declaration = { ttlSeconds } as unknown as PageCacheDeclaration;
      expectPlainError(() => normalizePageCache("/cached", declaration));
    }
    const declaration = { ttlSeconds: "60" } as unknown as PageCacheDeclaration;
    expectTypeError(() => normalizePageCache("/cached", declaration));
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
    expectPlainError(() =>
      normalizePageCache("/search", {
        ttlSeconds: 60,
        varyQuery: [""],
      }),
    );
    expectTypeError(() =>
      normalizePageCache("/search", {
        ttlSeconds: 60,
        varyQuery: [42],
      } as unknown as PageCacheDeclaration),
    );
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
      normalizePageCache("/cached", {
        tags: [defineCacheTag("a"), defineCacheTag("a"), defineCacheTag("b"), defineCacheTag("a")],
        ttlSeconds: 60,
      }).tags,
    ).toEqual(["a", "b"]);
  });

  it("rejects tags that are not defineCacheTag declarations", () => {
    const notArray = { tags: "numbers", ttlSeconds: 60 } as unknown as PageCacheDeclaration;
    expect(() => normalizePageCache("/cached", notArray)).toThrow(
      new TypeError(
        "cache for /cached must declare tags as an array of defineCacheTag() declarations",
      ),
    );
    expect(() =>
      normalizePageCache("/cached", {
        tags: [duneTag as never],
        ttlSeconds: 60,
      }),
    ).toThrow("must declare tags with defineCacheTag(), not filled cache tag targets");
    for (const tags of [["numbers"], [42], [null]]) {
      const declaration = { tags, ttlSeconds: 60 } as unknown as PageCacheDeclaration;
      expect(() => normalizePageCache("/cached", declaration)).toThrow(
        "must declare tags with defineCacheTag(), not string tags",
      );
    }
    expect(() =>
      normalizePageCache("/cached", {
        tags: Array.from({ length: 33 }, () => defineCacheTag("numbers")),
        ttlSeconds: 60,
      }),
    ).toThrow("cache for /cached must list at most 32 cache tags: 33");
  });
});

describe("withCacheTags", () => {
  it("carries dynamic tags beside the props", () => {
    expect(
      resolveLoadOutcome("/books/[slug]", withCacheTags({ title: "Dune" }, [duneTag, duneTag])),
    ).toEqual({
      cacheTags: ["book:dune"],
      kind: "props",
      props: { title: "Dune" },
    });
  });

  it("validates dynamic tags like declared tags", () => {
    expect(() => resolveLoadOutcome("/p", withCacheTags({}, ["t" as never]))).toThrow(
      "must list cache tags declared with defineCacheTag(), not string tags",
    );
    expect(() => resolveLoadOutcome("/p", withCacheTags({}, [bookTag]))).toThrow(
      "without values: fill its placeholders with .for({ ... })",
    );
    expect(() =>
      resolveLoadOutcome(
        "/p",
        withCacheTags(
          {},
          Array.from({ length: 33 }, () => defineCacheTag("t")),
        ),
      ),
    ).toThrow("must list at most 32 cache tags: 33");
  });

  it("rejects reserved keys inside tagged props", () => {
    expect(() =>
      resolveLoadOutcome("/p", withCacheTags({ params: {} }, [defineCacheTag("t")])),
    ).toThrow("reserved keys");
  });

  it("derives LoadProps through the tagged result", () => {
    expectTypeOf<LoadProps<typeof taggedLoad>>().toEqualTypeOf<{ title: string }>();
    expectTypeOf<LoadProps<typeof branchTaggedLoad>>().toEqualTypeOf<{ title: string }>();
  });
});

function taggedLoad(): ReturnType<typeof withCacheTags<{ title: string }>> {
  return withCacheTags({ title: "Dune" }, [duneTag]);
}

function branchTaggedLoad():
  | ReturnType<typeof withCacheTags<{ title: string }>>
  | ReturnType<typeof notFound> {
  return withCacheTags({ title: "Dune" }, [duneTag]);
}
