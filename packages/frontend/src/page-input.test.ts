import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { makeSchema, v } from "@kamski-js/validation";
import { resolveConfig } from "./config.ts";
import { outcomeToResponse } from "./routing/page-response.ts";
import {
  assertPageInputDeclaration,
  markdownParamsSchema,
  validatePageInput,
} from "./routing/page-input.ts";
import { definePage, routeModule, type PageProps } from "./routing/page-declaration.ts";
import type { LoadContext } from "./routing/load.ts";
import { fakeEntry } from "./runtime.test-helpers.ts";

const idParam = v.coerce.number({ int: true, min: 1 });
const pageSearch = v.default(v.coerce.number({ int: true, min: 1 }), 1);
const tagSearch = v.array(v.string());
const qSearch = v.optional(v.string());
const itemPage = definePage({
  params: v.object({ id: idParam }),
  render: "server",
  searchParams: v.object({ page: pageSearch, q: qSearch, tag: tagSearch }),
  load: ({ params, searchParams }) => {
    expectTypeOf(params.id).toEqualTypeOf<number>();
    expectTypeOf(searchParams.page).toEqualTypeOf<number>();
    expectTypeOf(searchParams.q).toEqualTypeOf<string | undefined>();
    expectTypeOf(searchParams.tag).toEqualTypeOf<string[]>();
    return { id: params.id };
  },
});

const annotatedPage = definePage({
  render: "server",
  searchParams: v.object({ q: qSearch }),
  load({
    ctx,
    searchParams,
  }: LoadContext<{ tenant: string }, string, Record<never, never>, { q?: string }>) {
    return { q: searchParams.q, tenant: ctx.tenant };
  },
});

describe("validatePageInput", () => {
  it("hands load typed values and ignores undeclared search keys", () => {
    const outcome = validatePageInput(itemPage, { id: "7" }, "?q=hat&q=cap&tag=a&tag=b&extra=1");
    expect(outcome).toEqual({
      kind: "ok",
      params: { id: 7 },
      searchParams: { page: 1, q: "hat", tag: ["a", "b"] },
    });
    expect(annotatedPage.render).toBe("server");
    const propsParams: PageProps<typeof itemPage>["params"] = { id: 7 };
    const propsPage: PageProps<typeof itemPage>["searchParams"]["page"] = 1;
    expect([propsParams.id, propsPage]).toEqual([7, 1]);
  });

  it("answers a path param mismatch as notfound and a search mismatch with issues", () => {
    expect(validatePageInput(itemPage, { id: "x" }, "?tag=a")).toEqual({ kind: "notfound" });
    expect(validatePageInput(itemPage, { id: "0" }, "?tag=a")).toEqual({ kind: "notfound" });
    const outcome = validatePageInput(itemPage, { id: "7" }, "?page=two");
    expect(outcome.kind).toBe("invalid");
    if (outcome.kind === "invalid") {
      expect(outcome.issues.map((issue) => [issue.path, issue.code])).toEqual([
        [["searchParams", "page"], "not_a_number"],
        [["searchParams", "tag"], "required"],
      ]);
    }
  });

  it("rejects undeclared search keys only under a strict declaration", () => {
    const strict = { searchParams: v.object({ q: v.optional(v.string()) }, { strict: true }) };
    expect(validatePageInput(strict, {}, "?q=x")).toEqual({
      kind: "ok",
      params: {},
      searchParams: { q: "x" },
    });
    const outcome = validatePageInput(strict, {}, "?extra=1");
    expect(outcome.kind).toBe("invalid");
    if (outcome.kind === "invalid") {
      expect(outcome.issues).toEqual([
        {
          code: "unknown_field",
          message: "extra is not a declared field",
          params: { field: "extra" },
          path: ["searchParams", "extra"],
        },
      ]);
    }
  });

  it("passes empty objects when nothing is declared", () => {
    expect(validatePageInput({}, { id: "7" }, "?q=x")).toEqual({
      kind: "ok",
      params: {},
      searchParams: {},
    });
  });

  it("collects a repeated array key under an optional declaration", () => {
    const tag = v.optional(v.array(v.string()));
    const declaration = { searchParams: v.object({ tag }) };
    expect(validatePageInput(declaration, {}, "?tag=a&tag=b")).toEqual({
      kind: "ok",
      params: {},
      searchParams: { tag: ["a", "b"] },
    });
    expect(validatePageInput(declaration, {}, "")).toEqual({
      kind: "ok",
      params: {},
      searchParams: {},
    });
  });

  it("reports a non-object search schema through validation", () => {
    const outcome = validatePageInput({ searchParams: v.string() as never }, {}, "?q=x");
    expect(outcome.kind).toBe("invalid");
  });

  it("synthesizes markdown params from the pattern", () => {
    expect(markdownParamsSchema("/about")).toBeUndefined();
    const schema = markdownParamsSchema("/blog/[slug]/[...rest]");
    expect(schema?.run({ rest: ["a", "b"], slug: "x" })).toEqual({
      ok: true,
      value: { rest: ["a", "b"], slug: "x" },
    });
    expect(() => {
      assertPageInputDeclaration("/blog/[slug]", { params: markdownParamsSchema("/blog/[slug]") });
    }).not.toThrow();
  });
});

describe("assertPageInputDeclaration", () => {
  it("requires a params declaration naming exactly the path parameters", () => {
    expect(() => {
      assertPageInputDeclaration("/items/[id]", {});
    }).toThrow("page /items/[id] does not declare its path parameters in params: id");
    const wrong = v.object({ slug: v.string() });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: wrong });
    }).toThrow(
      "declares params fields that do not match its path parameters (not declared: id; not in the path: slug)",
    );
    const extra = v.object({ id: v.string(), slug: v.string() });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: extra });
    }).toThrow("(not in the path: slug)");
    expect(() => {
      assertPageInputDeclaration("/about", { params: wrong });
    }).toThrow("(not in the path: slug)");
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: v.object({ id: v.string() }) });
    }).not.toThrow();
    expect(() => {
      assertPageInputDeclaration("/about", { params: v.object({}) });
    }).not.toThrow();
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: v.object({}) });
    }).toThrow("(not declared: id)");
  });

  it("rejects params declarations outside an object schema", () => {
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: {} as never });
    }).toThrow("page /items/[id] must declare params as a schema");
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: v.string() as never });
    }).toThrow("must declare params as an object schema naming its fields");
    const undescribed = makeSchema<Record<string, unknown>>((value) => ({
      ok: true,
      value: value as Record<string, unknown>,
    }));
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: undescribed });
    }).toThrow("declares its params schema without a description");
  });

  it("rejects param fields the transport cannot deliver as segments", () => {
    const number = v.object({ id: v.number() });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: number });
    }).toThrow("must declare params.id as a string-like schema for the path segment [id]");
    const optional = v.object({ id: v.optional(v.string()) });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: optional });
    }).toThrow("must declare params.id as a string-like schema");
    const fallback = v.object({ id: v.default(v.string(), "x") });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: fallback });
    }).toThrow("must declare params.id as a string-like schema");
    const scalar = v.object({ path: v.string() });
    expect(() => {
      assertPageInputDeclaration("/files/[...path]", { params: scalar });
    }).toThrow("must declare params.path as an array of string-like segment schemas");
    const numbers = v.object({ path: v.array(v.number()) });
    expect(() => {
      assertPageInputDeclaration("/files/[...path]", { params: numbers });
    }).toThrow("must declare params.path as an array of string-like segment schemas");
    const rest = v.object({ path: v.array(v.string()) });
    expect(() => {
      assertPageInputDeclaration("/files/[...path]", { params: rest });
    }).not.toThrow();
    const file = v.object({ id: v.file() });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: file });
    }).toThrow("declares v.file in params: files arrive only in a body");
    const literal = v.object({ id: v.literal("top") });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: literal });
    }).not.toThrow();
    const numericLiteral = v.object({ id: v.literal(1) });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: numericLiteral });
    }).toThrow("must declare params.id as a string-like schema");
    const choice = v.union([v.literal("a"), v.literal("b")]);
    const union = v.object({ id: choice });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: union });
    }).not.toThrow();
    const reference = makeSchema<string>(
      (value) =>
        typeof value === "string"
          ? { ok: true, value }
          : {
              issues: [{ code: "not_a_string", message: "id must be a string", path: [] }],
              ok: false,
            },
      { collection: "items", kind: "reference" },
    );
    const referenced = v.object({ id: reference });
    expect(() => {
      assertPageInputDeclaration("/items/[id]", { params: referenced });
    }).not.toThrow();
  });
});

describe("assertPageInputDeclaration searchParams", () => {
  it("rejects search fields the transport cannot deliver as strings", () => {
    const render = "server" as const;
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: {} as never });
    }).toThrow("page /search must declare searchParams as a schema");
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: v.string() as never });
    }).toThrow("must declare searchParams as an object schema naming its fields");
    const number = v.object({ page: v.number() });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: number });
    }).toThrow(
      "must declare searchParams.page as a string-like schema or an array of string-like schemas",
    );
    const nested = v.object({ filter: v.object({ q: v.string() }) });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: nested });
    }).toThrow("must declare searchParams.filter as a string-like schema");
    const numbers = v.object({ page: v.array(v.number()) });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: numbers });
    }).toThrow("must declare searchParams.page as a string-like schema");
    const file = v.object({ upload: v.file() });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: file });
    }).toThrow("declares v.file in searchParams: files arrive only in a body");
    const flag = v.object({ flag: v.coerce.boolean() });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: flag });
    }).not.toThrow();
    const optionalString = v.optional(v.string());
    const optionalItems = v.array(optionalString);
    const optionalArray = v.object({ tag: optionalItems });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: optionalArray });
    }).toThrow("must declare searchParams.tag as a string-like schema");
    const uploadChoice = v.union([v.string(), v.file()]);
    const unionFile = v.object({ upload: uploadChoice });
    expect(() => {
      assertPageInputDeclaration("/search", { render, searchParams: unionFile });
    }).toThrow("declares v.file in searchParams: files arrive only in a body");
  });

  it("keeps searchParams off static pages", () => {
    const searchParams = v.object({ q: v.optional(v.string()) });
    expect(() => {
      assertPageInputDeclaration("/search", { searchParams });
    }).toThrow(
      'page /search declares searchParams but does not render on the server or in the browser: declare render "server" or "client"',
    );
    expect(() => {
      assertPageInputDeclaration("/search", { render: "static", searchParams });
    }).toThrow("declares searchParams but does not render on the server or in the browser");
    expect(() => {
      assertPageInputDeclaration("/search", { render: "client", searchParams });
    }).not.toThrow();
  });

  it("holds cache varyQuery inside the declared search fields", () => {
    const searchParams = v.object({ q: v.optional(v.string()) });
    const cache = { ttlSeconds: 60, varyQuery: ["q"] };
    expect(() => {
      assertPageInputDeclaration("/search", { cache, render: "server", searchParams });
    }).not.toThrow();
    const stray = { ttlSeconds: 60, varyQuery: ["page"] };
    expect(() => {
      assertPageInputDeclaration("/search", { cache: stray, render: "server", searchParams });
    }).toThrow(
      'page /search cache varyQuery names "page", which is not a declared searchParams field',
    );
    expect(() => {
      assertPageInputDeclaration("/search", { cache, render: "server" });
    }).toThrow('cache varyQuery names "q", which is not a declared searchParams field');
  });

  it("accepts params and searchParams as page declaration fields", () => {
    const mod = routeModule({
      default: () => null,
      page: itemPage,
    });
    expect(mod.params).toBe(itemPage.params);
    expect(mod.searchParams).toBe(itemPage.searchParams);
  });
});

describe("invalid page input response", () => {
  it("answers 400 with the issues", async () => {
    const issues = [
      {
        code: "not_a_number",
        message: "page must be a number",
        params: { field: "page" },
        path: ["searchParams", "page"],
      },
    ];
    const response = await outcomeToResponse({
      config: resolveConfig({}),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { invalid: { issues } },
      renderer: fakeEntry(),
    });
    expect(response?.status).toBe(400);
    expect(response?.headers.get("content-type")).toBe("application/json");
    expect(await response?.json()).toEqual({ error: "validation_failed", issues });
  });
});
