import { Signal, signal } from "@preact/signals";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import {
  SerializeError,
  SignalDeserializeError,
  deserialize,
  serialize,
} from "../src/serializer.ts";

function roundtrip(value: unknown): unknown {
  return deserialize(serialize(value), { createSignal: (inner) => signal(inner) });
}

describe("serialize/deserialize roundtrip", () => {
  it("roundtrips primitives and special numbers", () => {
    expect(roundtrip(null)).toBeNull();
    expect(roundtrip(undefined)).toBeUndefined();
    expect(roundtrip(42)).toBe(42);
    expect(roundtrip(Number.NaN)).toBeNaN();
    expect(roundtrip(Infinity)).toBe(Infinity);
    expect(roundtrip(-Infinity)).toBe(-Infinity);
    expect(roundtrip("text")).toBe("text");
    expect(roundtrip(true)).toBe(true);
    expect(roundtrip(10n)).toBe(10n);
    expect(Object.is(roundtrip(-0), -0)).toBe(true);
  });
  it("roundtrips __proto__ as an own property without polluting prototypes", () => {
    const value = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>,
      decoded = roundtrip(value) as Record<string, unknown>;
    expect(Object.hasOwn(decoded, "__proto__")).toBe(true);
    expect(decoded.__proto__).toEqual({ polluted: true });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("decodes __proto__ with a full data descriptor and an untouched prototype", () => {
    const value = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>,
      decoded = roundtrip(value) as Record<string, unknown>;
    expect(Object.getOwnPropertyDescriptor(decoded, "__proto__")).toEqual({
      configurable: true,
      enumerable: true,
      value: { polluted: true },
      writable: true,
    });
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(Object.keys(decoded)).toEqual(["__proto__"]);
  });
  it("roundtrips Date and RegExp", () => {
    const date = new Date("2026-11-26T00:00:00.000Z");
    expect(roundtrip(date)).toEqual(date);
    expect(roundtrip(/ab+c/giu)).toEqual(/ab+c/giu);
  });
  it("roundtrips arrays, plain objects, Map and Set", () => {
    expect(roundtrip([1, "a", [true]])).toEqual([1, "a", [true]]);
    expect(roundtrip({ a: 1, b: { c: [2] } })).toEqual({ a: 1, b: { c: [2] } });
    expect(roundtrip(new Map([["k", 1]]))).toEqual(new Map([["k", 1]]));
    expect(roundtrip(new Set([1, 2]))).toEqual(new Set([1, 2]));
    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto.x = 1;
    expect(roundtrip(nullProto)).toEqual({ x: 1 });
    const sparse: unknown[] = [];
    sparse.length = 2;
    expect(serialize(sparse)).toBe('["arr",0,[null,null]]');
    expect(roundtrip(sparse)).toEqual([null, null]);
  });
  it("preserves shared references and cycles", () => {
    const shared = { n: 1 },
      decoded = roundtrip([shared, shared]) as { n: number }[];
    expect(decoded[0]).toBe(decoded[1]);
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    const decodedCyclic = roundtrip(cyclic) as Record<string, unknown>;
    expect(decodedCyclic.self).toBe(decodedCyclic);
  });
  it("preserves shared references and cycles for arrays, Maps and Sets", () => {
    const sharedArr = [1, 2],
      decodedArr = roundtrip([sharedArr, sharedArr]) as unknown[][];
    expect(decodedArr[0]).toBe(decodedArr[1]);
    const cyclicArr: unknown[] = [1];
    cyclicArr.push(cyclicArr);
    const decodedCyclicArr = roundtrip(cyclicArr) as unknown[];
    expect(decodedCyclicArr[1]).toBe(decodedCyclicArr);
    const sharedMap = new Map([["k", 1]]),
      decodedMap = roundtrip([sharedMap, sharedMap]) as Map<string, number>[];
    expect(decodedMap[0]).toBe(decodedMap[1]);
    const cyclicMap = new Map();
    cyclicMap.set("self", cyclicMap);
    const decodedCyclicMap = roundtrip(cyclicMap) as Map<string, unknown>;
    expect(decodedCyclicMap.get("self")).toBe(decodedCyclicMap);
    const sharedSet = new Set([1]),
      decodedSet = roundtrip([sharedSet, sharedSet]) as Set<number>[];
    expect(decodedSet[0]).toBe(decodedSet[1]);
    const cyclicSet = new Set<unknown>();
    cyclicSet.add(cyclicSet);
    const decodedCyclicSet = roundtrip(cyclicSet) as Set<unknown>;
    expect([...decodedCyclicSet][0]).toBe(decodedCyclicSet);
  });
  it("roundtrips signals by value", () => {
    const decoded = roundtrip(signal(7));
    expect(decoded).toBeInstanceOf(Signal);
    expect((decoded as Signal<number>).value).toBe(7);
  });
  it("roundtrips arbitrary JSON values (property)", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        expect(roundtrip(v)).toEqual(v);
      }),
    );
  });
});

describe("serialize errors", () => {
  it("rejects functions, symbols and class instances", () => {
    expect(() => serialize(() => 1)).toThrow(SerializeError);
    expect(() => serialize(Symbol("s"))).toThrow("a symbol is not serializable");
    class Foo {
      x = 1;
    }
    expect(() => serialize(new Foo())).toThrow("not serializable");
  });
  it("enforces max depth on encode and decode", () => {
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 10; i += 1) {
      cursor.next = {};
      cursor = cursor.next as Record<string, unknown>;
    }
    expect(() => serialize(deep, { maxDepth: 3 })).toThrow("exceeds the serializer max depth of 3");
    const text = serialize(deep);
    expect(() =>
      deserialize(text, { createSignal: (inner) => signal(inner), maxDepth: 3 }),
    ).toThrow("exceeds the serializer max depth of 3");
  });
  it("enforces the exact max depth boundary on encode and decode", () => {
    const nesters: Record<string, (levels: number) => unknown> = {
      array: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = [v];
        }
        return v;
      },
      map: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = new Map([["x", v]]);
        }
        return v;
      },
      object: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = { x: v };
        }
        return v;
      },
      mapKey: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = new Map([[v, 1]]);
        }
        return v;
      },
      signal: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = signal(v);
        }
        return v;
      },
      set: (levels) => {
        let v: unknown = 0;
        for (let i = 0; i < levels; i += 1) {
          v = new Set([v]);
        }
        return v;
      },
    };
    for (const make of Object.values(nesters)) {
      for (let levels = 1; levels <= 4; levels += 1) {
        const v = make(levels);
        expect(() => serialize(v, { maxDepth: levels })).not.toThrow();
        expect(() => serialize(v, { maxDepth: levels - 1 })).toThrow(
          `exceeds the serializer max depth of ${levels - 1}`,
        );
        const text = serialize(v);
        expect(() =>
          deserialize(text, { createSignal: (inner) => signal(inner), maxDepth: levels }),
        ).not.toThrow();
        expect(() =>
          deserialize(text, { createSignal: (inner) => signal(inner), maxDepth: levels - 1 }),
        ).toThrow(`exceeds the serializer max depth of ${levels - 1}`);
      }
    }
  });
  it("rejects functions with a precise message and a named error", () => {
    let caught: unknown;
    try {
      serialize(() => 1);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SerializeError);
    expect((caught as Error).name).toBe("SerializeError");
    expect((caught as Error).message).toBe(
      "a function is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal",
    );
  });
  it("decodes object properties as enumerable, writable and configurable", () => {
    const decoded = roundtrip({ a: 1 }) as Record<string, unknown>;
    expect(Object.getOwnPropertyDescriptor(decoded, "a")).toEqual({
      configurable: true,
      enumerable: true,
      value: 1,
      writable: true,
    });
    decoded.a = 2;
    expect(decoded.a).toBe(2);
    delete decoded.a;
    expect("a" in decoded).toBe(false);
  });
});

describe("deserialize validation", () => {
  it("rejects unknown refs and invalid tags on decode", () => {
    expect(() => deserialize('{"$":"bogus"}')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["ref",99]')).toThrow("encoded ref 99 names no earlier value");
    expect(() => deserialize('["ref",0]')).toThrow("encoded ref 0 names no earlier value");
    expect(() => deserialize('["bogus"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["ref","__proto__"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["arr",0,{}]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(deserialize("42")).toBe(42);
    expect(deserialize('["arr",0,[42]]')).toEqual([42]);
    expect(() => deserialize('["arr",0,[{}]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["str",42]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["bool","yes"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["num","bogus"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["obj",0,["x"]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["obj",0,[[42,null]]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["map",0,["x"]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('{"$":"str","v":42}')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('{"$":"obj","id":0,"entries":["x"]}')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize(serialize(signal(1)))).toThrow(SignalDeserializeError);
    expect(() => deserialize(serialize(signal(1)))).toThrow(
      "deserializing a signal requires a createSignal option",
    );
  });
  it("encodes primitives inline and dates as epoch milliseconds", () => {
    expect(serialize({ a: "x", b: true, n: 1, z: null })).toBe(
      '["obj2",0,["a","x","b",true,"n",1,"z",null]]',
    );
    expect(serialize("x")).toBe('"x"');
    expect(serialize(new Date("2026-11-26T00:00:00.000Z"))).toBe(
      `["date",${Date.parse("2026-11-26T00:00:00.000Z")}]`,
    );
    expect(deserialize('"x"')).toBe("x");
    expect(deserialize("true")).toBe(true);
    expect(deserialize("null")).toBeNull();
    expect(() => serialize(new Date(Number.NaN))).toThrow("an invalid Date is not serializable");
    expect(() => deserialize('["date","2026-11-26"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["date",1.5]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["date",null]')).toThrow(
      "encoded value does not match the serializer format",
    );
  });
  it("rejects encodings outside the current format", () => {
    expect(() => deserialize('["str","x"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["bool",true]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["null"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["num",1]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["date","2026-11-26T00:00:00.000Z"]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('{"$":"str","v":"x"}')).toThrow(
      "encoded value does not match the serializer format",
    );
  });
});

describe("serializer pair formats", () => {
  it("writes flat key and value items for objects and maps", () => {
    expect(serialize({ nested: { a: 1 } })).toBe('["obj2",0,["nested",["obj2",1,["a",1]]]]');
    expect(serialize(new Map([["k", 1]]))).toBe('["map2",0,["k",1]]');
  });

  it("reads the previous pair form for objects and maps", () => {
    expect(deserialize('["obj",0,[["a",1],["b",["obj",1,[["c",2]]]]]]')).toEqual({
      a: 1,
      b: { c: 2 },
    });
    expect(deserialize('["map",0,[["k",1],[["date",0],2]]]')).toEqual(
      new Map<unknown, unknown>([
        ["k", 1],
        [new Date(0), 2],
      ]),
    );
    const decoded = deserialize('["obj",0,[["__proto__",1]]]') as Record<string, unknown>;
    expect(Object.hasOwn(decoded, "__proto__")).toBe(true);
  });

  it("rejects flat items without a complete key and value sequence", () => {
    expect(() => deserialize('["obj2",0,["a"]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["obj2",0,[42,null]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["map2",0,["k"]]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["map2",0,{}]')).toThrow(
      "encoded value does not match the serializer format",
    );
  });
});

describe("serialize flat objects", () => {
  it("round-trips every primitive value kind", () => {
    const value = {
      big: 10n,
      count: 3,
      flag: false,
      missing: undefined,
      name: "x</script>",
      nothing: null,
      ratio: 1.5,
    };
    expect(serialize(value)).toBe(
      '["obj2",0,["big",["bigint","10"],"count",3,"flag",false,"missing",["undef"],"name","x</script>","nothing",null,"ratio",1.5]]',
    );
    expect(deserialize(serialize(value))).toEqual(value);
    expect(serialize({})).toBe('["obj2",0,[]]');
    expect(serialize(Object.create(null) as Record<string, unknown>)).toBe('["obj2",0,[]]');
  });

  it("falls back for nested and special values", () => {
    expect(deserialize(serialize({ nested: { a: 1 } }))).toEqual({ nested: { a: 1 } });
    const negZero = deserialize(serialize({ z: -0 })) as { z: number };
    expect(Object.is(negZero.z, -0)).toBe(true);
    const nan = deserialize(serialize({ z: Number.NaN })) as { z: number };
    expect(nan.z).toBeNaN();
    expect(() => serialize({ a: 1 }, { maxDepth: 0 })).toThrow(
      "exceeds the serializer max depth of 0",
    );
    expect(serialize({}, { maxDepth: 0 })).toBe('["obj2",0,[]]');
    expect(() => serialize({ a: 1 }, { maxDepth: -1 })).toThrow(
      "exceeds the serializer max depth of -1",
    );
  });
});
