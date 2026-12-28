import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "./access.ts";
import { defineCollection, reference } from "./declare.ts";
import { searchEntries } from "./search.ts";

describe("content specification vectors", () => {
  it("snapshots the search declaration", () => {
    const search = ["title"];
    const definition = defineCollection({
      runtime: "server",
      type: "data",
      dir: "data",
      schema: v.object({ title: v.string() }),
      search,
    });
    search.push("body");
    expect(definition.search).toEqual(["title"]);
  });

  it("snapshots entry data at access creation", () => {
    const data = { title: "Oak" };
    const access = createContentAccess({ posts: [{ id: "a", collection: "posts", data }] });
    data.title = "Pine";
    expect(access.getEntry("posts", "a")?.data).toEqual({ title: "Oak" });
  });

  it("rejects a whitespace-only reference id", () => {
    expect(reference("authors").run("  ").ok).toBe(false);
  });

  it("counts non-overlapping search occurrences", () => {
    const entries = [{ id: "a", collection: "posts", data: { title: "aaa" }, body: "" }];
    expect(searchEntries(entries, "aa", ["title"])[0]?.score).toBe(1);
  });

  it("rejects a locale request when no locales are declared", () => {
    const access = createContentAccess({
      posts: [{ id: "a", locale: "ja", collection: "posts", data: {} }],
    });
    expect(() => access.getCollection("posts", "ja")).toThrow("unknown locale");
  });
});

describe("content snapshot edges", () => {
  it("keeps cyclic and non-plain data values intact", () => {
    const cyclic: Record<string, unknown> = { title: "Oak" };
    cyclic["self"] = cyclic;
    cyclic["list"] = [cyclic];
    const when = new Date(0);
    const access = createContentAccess({
      posts: [{ id: "a", collection: "posts", data: { cyclic, when } }],
    });
    const data = access.getEntry("posts", "a")?.data as unknown as {
      cyclic: { self: unknown; list: unknown[] };
      when: Date;
    };
    expect(data.cyclic.self).toBe(data.cyclic);
    expect(data.cyclic.list[0]).toBe(data.cyclic);
    expect(data.when).toBe(when);
  });

  it("rejects a non-string trust declaration as a type error", () => {
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: 3 as never,
        dir: "posts",
        schema: v.object({}),
      }),
    ).toThrow(TypeError);
  });

  it("orders same-id search ties by locale in either input order", () => {
    const entries = [
      { id: "a", locale: "ja", collection: "posts", data: { title: "oak" }, body: "" },
      { id: "a", locale: "en", collection: "posts", data: { title: "oak" }, body: "" },
    ];
    expect(searchEntries(entries, "oak", ["title"]).map((result) => result.entry.locale)).toEqual([
      "en",
      "ja",
    ]);
  });
});

describe("content branch edges", () => {
  it("keeps a self-referencing array intact", () => {
    const list: unknown[] = [];
    list.push(list);
    const access = createContentAccess({
      posts: [{ id: "a", collection: "posts", data: { list } }],
    });
    const data = access.getEntry("posts", "a")?.data as unknown as { list: unknown[] };
    expect(data.list[0]).toBe(data.list);
  });

  it("names an undefined collection name value", () => {
    expect(() => reference(undefined as never)).toThrow("undefined");
  });

  it("orders three locale ties by locale", () => {
    const entries = ["ja", "en", "de"].map((locale) => ({
      id: "a",
      locale,
      collection: "posts",
      data: { title: "oak" },
      body: "",
    }));
    expect(searchEntries(entries, "oak", ["title"]).map((result) => result.entry.locale)).toEqual([
      "de",
      "en",
      "ja",
    ]);
  });
});

describe("content final branch edges", () => {
  it("orders a locale tie with the locale-less entry first in input", () => {
    const entries = [
      { id: "a", collection: "posts", data: { title: "oak" }, body: "" },
      { id: "a", locale: "en", collection: "posts", data: { title: "oak" }, body: "" },
    ];
    expect(searchEntries(entries, "oak", ["title"]).map((result) => result.entry.locale)).toEqual([
      "en",
      undefined,
    ]);
  });

  it("names a missing entry collection value", () => {
    expect(() => createContentAccess({ posts: [{ id: "a", data: {} }] })).toThrow("undefined");
  });
});
