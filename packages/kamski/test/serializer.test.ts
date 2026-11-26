import { Signal, signal } from "@preact/signals";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { SerializeError, deserialize, serialize } from "../src/serializer.ts";

function roundtrip(value: unknown): unknown {
  return deserialize(serialize(value));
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
    expect(() => serialize(Symbol("s"))).toThrow("not serializable: symbol");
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
    expect(() => serialize(deep, { maxDepth: 3 })).toThrow("max depth 3 exceeded");
    const text = serialize(deep);
    expect(() => deserialize(text, { maxDepth: 3 })).toThrow("max depth 3 exceeded");
  });
  it("rejects unknown refs and invalid tags on decode", () => {
    expect(() => deserialize('{"$":"ref","id":99}')).toThrow("unknown ref id: 99");
    expect(() => deserialize('{"$":"bogus"}')).toThrow("invalid encoded value");
  });
});
