import { describe, expect, it } from "vite-plus/test";
import { makeSchema, v } from "@kamski-js/validation";
import { definePage } from "./routing/page-declaration.ts";
import { pageHref } from "./routing/page-link.ts";

const idParam = v.coerce.number({ int: true, min: 1 });
const pageSearch = v.default(v.coerce.number({ int: true, min: 1 }), 1);
const tagSearch = v.array(v.string());
const qSearch = v.optional(v.string());
const pathParams = v.object({ path: v.array(v.string()) });
const itemPage = definePage({
  params: v.object({ id: idParam }),
  render: "server",
  searchParams: v.object({ page: pageSearch, q: qSearch, tag: tagSearch }),
});

describe("pageHref", () => {
  it("builds the path and query from the declaration", () => {
    expect(
      pageHref(itemPage, "/items/[id]", { params: { id: "7" }, searchParams: { tag: ["a"] } }),
    ).toBe("/items/7?tag=a");
    const search = { page: "2", q: "a b", tag: ["x", "y"] };
    expect(pageHref(itemPage, "/items/[id]", { params: { id: "07" }, searchParams: search })).toBe(
      "/items/7?page=2&q=a+b&tag=x&tag=y",
    );
  });

  it("builds static and rest links and encodes segments", () => {
    const home = definePage({ render: "static" });
    expect(pageHref(home, "/")).toBe("/");
    expect(pageHref(home, "/about")).toBe("/about");
    const files = definePage({
      params: pathParams,
      render: "server",
    });
    expect(pageHref(files, "/files/[...path]", { params: { path: ["a/b", ".."] } })).toBe(
      "/files/a%2Fb/%2E%2E",
    );
    expect(pageHref(files, "/files/[...path]", { params: { path: [] } })).toBe("/files");
  });

  it("rejects names and values outside the declaration at runtime", () => {
    expect(() => pageHref(itemPage, "/items/[id]", { params: { slug: "7" } } as never)).toThrow(
      "pageHref for /items/[id] names params.slug, which the page does not declare",
    );
    expect(() =>
      pageHref(itemPage, "/items/[id]", { params: { id: "x" }, searchParams: { tag: [] } }),
    ).toThrow("does not match the declared params");
    const search = { page: "1", stray: "x", tag: [] };
    expect(() =>
      pageHref(itemPage, "/items/[id]", { params: { id: "7" }, searchParams: search }),
    ).toThrow("names searchParams.stray, which the page does not declare");
    const files = definePage({
      params: pathParams,
      render: "server",
    });
    expect(() => pageHref(files, "/files/[...rest]", { params: { path: ["a"] } } as never)).toThrow(
      "pageHref for /files/[...rest] is missing params.rest",
    );
    expect(() => pageHref(files, "/files/[...path]", { params: { path: [""] } })).toThrow(
      "params.path must not contain an empty segment string",
    );
    const slug = definePage({ params: v.object({ slug: v.string() }), render: "server" });
    expect(() => pageHref(slug, "/posts/[slug]", { params: { slug: "" } })).toThrow(
      "params.slug must not be an empty segment string",
    );
    expect(() => pageHref(slug, "/posts/[id]", { params: { slug: "x" } } as never)).toThrow(
      "pageHref for /posts/[id] is missing params.id",
    );
    expect(pageHref(null as never, "/about")).toBe("/about");
    expect(
      pageHref(itemPage, "/items/[id]", {
        params: { id: "7" },
        searchParams: { q: undefined, tag: [] },
      } as never),
    ).toBe("/items/7");
    expect(() => pageHref({ params: {} } as never, "/items/[id]", { params: {} } as never)).toThrow(
      "pageHref for /items/[id] is missing params.id",
    );
    const bare = { params: v.string() };
    expect(() => pageHref(bare as never, "/items/[id]", { params: {} } as never)).toThrow(
      "does not match the declared params",
    );
    const silent = makeSchema<Record<string, unknown>>(() => ({ issues: [], ok: false }), {
      kind: "object",
      shape: {},
    });
    expect(() => pageHref({ searchParams: silent } as never, "/search", {})).toThrow(
      "does not match the declared searchParams: invalid",
    );
  });

  it("writes boolean and bigint search values and rejects object values", () => {
    const count = makeSchema<bigint>(
      (value) =>
        typeof value === "bigint"
          ? { ok: true, value }
          : {
              issues: [{ code: "not_a_bigint", message: "count must be a bigint", path: [] }],
              ok: false,
            },
      { kind: "string" },
    );
    const searchParams = v.object({ count, flag: v.boolean() });
    const page = { render: "server", searchParams };
    const input = { searchParams: { count: 10n, flag: true } };
    expect(pageHref(page as never, "/search", input as never)).toBe("/search?count=10&flag=true");
    const filter = v.object({ q: v.string() });
    const nested = { render: "server", searchParams: v.object({ filter }) };
    const nestedInput = { searchParams: { filter: { q: "x" } } };
    expect(() => pageHref(nested as never, "/search", nestedInput as never)).toThrow(
      "searchParams.filter must be a string, number, boolean, or bigint",
    );
  });
});
