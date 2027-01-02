import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "./access.ts";

function entryData(data: unknown): Record<string, unknown> {
  const access = createContentAccess({
    posts: [{ collection: "posts", data, id: "a" }],
  });
  const entry = access.getEntry("posts", "a") as unknown as
    | { data: Record<string, unknown> }
    | undefined;
  if (entry === undefined) {
    throw new Error("expected the post entry");
  }
  return entry.data;
}

describe("prototype-named content data", () => {
  it("keeps a __proto__ data key as an own frozen property", () => {
    const data = entryData(JSON.parse('{"__proto__":{"polluted":true},"title":"x"}'));
    expect(Object.hasOwn(data, "__proto__")).toBe(true);
    expect(Object.keys(data).toSorted()).toEqual(["__proto__", "title"]);
    expect(data["__proto__"]).toEqual({ polluted: true });
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.isFrozen(data)).toBe(true);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("keeps nested __proto__ keys and shared references intact", () => {
    const shared: unknown = JSON.parse('{"__proto__":1}');
    const data = entryData({ first: shared, second: shared });
    expect(data.first).toBe(data.second);
    expect(Object.hasOwn(data.first as object, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(data.first)).toBe(Object.prototype);
  });

  it("does not read search fields from Object.prototype", () => {
    const access = createContentAccess({
      toString: [{ collection: "toString", data: { title: "hello" }, id: "a" }],
    });
    expect(() => access.searchCollection("toString", "hello")).toThrow("declares no search fields");
    const declared = createContentAccess(
      {
        toString: [{ collection: "toString", data: { title: "hello" }, id: "a" }],
      },
      { searchFields: { toString: ["title"] } },
    );
    expect(declared.searchCollection("toString", "hello").map((result) => result.entry.id)).toEqual(
      ["a"],
    );
  });
});
