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
