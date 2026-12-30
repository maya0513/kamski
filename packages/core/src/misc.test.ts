import { describe, expect, it } from "vite-plus/test";
import { assertPositiveInteger } from "./assert.ts";
import { isHttpToken } from "./http-token.ts";
import { errorMessage, unknownKeyOf } from "./error.ts";
import { deepFreezePlain, isRecord, mutable } from "./record.ts";

describe("deepFreezePlain", () => {
  it("freezes plain objects and arrays deeply, including cycles", () => {
    const nested: { list: number[]; self?: unknown } = { list: [1, 2] };
    nested.self = nested;
    const value = { nested, plain: Object.assign(Object.create(null), { x: 1 }) };
    expect(deepFreezePlain(value)).toBe(value);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(nested)).toBe(true);
    expect(Object.isFrozen(nested.list)).toBe(true);
    expect(Object.isFrozen(value.plain)).toBe(true);
    expect(() => {
      nested.list.push(3);
    }).toThrow(TypeError);
  });

  it("does not invoke getters while freezing", () => {
    let invoked = false;
    const value = {
      get lazy(): { count: number } {
        invoked = true;
        return { count: 0 };
      },
    };
    deepFreezePlain(value);
    expect(invoked).toBe(false);
    expect(Object.isFrozen(value)).toBe(true);
  });

  it("passes custom-prototype values and primitives through untouched", () => {
    const store = Object.assign([], { state: { count: 0 } }) as { count: number }[] & {
      state: { count: number };
    };
    Object.setPrototypeOf(store, Object.create(Array.prototype) as object);
    const list = store;
    list.push({ count: 0 });
    const value = { list, store, when: new Date(0), fn: () => 1 };
    deepFreezePlain(value);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(store)).toBe(false);
    expect(Object.isFrozen(store.state)).toBe(false);
    store.state.count = 1;
    expect(store.state.count).toBe(1);
    expect(Object.isFrozen(list)).toBe(false);
    list.push({ count: 1 });
    expect(list).toHaveLength(2);
    expect(deepFreezePlain(42)).toBe(42);
    expect(deepFreezePlain(null)).toBeNull();
    expect(deepFreezePlain(store)).toBe(store);
  });
});

describe("mutable", () => {
  it("declares a plain subtree that deep freeze leaves mutable", () => {
    const counters = mutable({ count: 0 });
    const list = mutable([{ count: 0 }]);
    const value = { counters, list, fixed: { count: 0 } };
    deepFreezePlain(value);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(counters)).toBe(false);
    expect(Object.isFrozen(list)).toBe(false);
    expect(Object.isFrozen(list[0])).toBe(false);
    expect(Object.isFrozen(value.fixed)).toBe(true);
    counters.count = 1;
    list.push({ count: 1 });
    expect(counters.count).toBe(1);
    expect(list).toHaveLength(2);
    expect(Object.keys(counters)).toEqual(["count"]);
  });

  it("does not exempt mutable values when freeze must ignore the declaration", () => {
    const value = { nested: mutable({ count: 0 }) };
    deepFreezePlain(value, { respectMutable: false });
    expect(Object.isFrozen(value.nested)).toBe(true);
  });

  it("rejects non-objects and already frozen values", () => {
    expect(() => mutable(42 as never)).toThrow(TypeError);
    expect(() => mutable(null as never)).toThrow(TypeError);
    expect(() => mutable(Object.freeze({ count: 0 }))).toThrow("already frozen");
  });
});

describe("isRecord", () => {
  it("accepts plain objects only", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("x")).toBe(false);
  });
});

describe("isHttpToken", () => {
  it("accepts RFC token characters and rejects separators and empty names", () => {
    expect(isHttpToken("x-csrf-token")).toBe(true);
    expect(isHttpToken("kamski_session")).toBe(true);
    expect(isHttpToken("")).toBe(false);
    expect(isHttpToken("bad header")).toBe(false);
    expect(isHttpToken("a:b")).toBe(false);
    expect(isHttpToken("a;b")).toBe(false);
  });
});

describe("assertPositiveInteger", () => {
  it("accepts positive integers and rejects zero, negatives, and fractions", () => {
    expect(() => {
      assertPositiveInteger("limit", 1);
      assertPositiveInteger("limit", 2);
    }).not.toThrow();
    for (const value of [0, -1, 1.5, Number.NaN]) {
      expect(() => {
        assertPositiveInteger("limit", value);
      }).toThrow("limit must be a positive integer");
    }
  });
});

describe("errorMessage and unknownKeyOf", () => {
  it("reads Error messages and stringifies other values", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(42)).toBe("42");
  });

  it("finds the first unknown key for set and array known lists", () => {
    expect(unknownKeyOf({ a: 1, b: 2 }, new Set(["a"]))).toBe("b");
    expect(unknownKeyOf({ a: 1 }, ["a"])).toBeUndefined();
    expect(unknownKeyOf({ a: 1, c: 3 }, ["a"])).toBe("c");
  });
});
