import { signal } from "@preact/signals";
import { describe, expect, it } from "vite-plus/test";
import { deserialize, serialize } from "./serializer.ts";

function roundtrip(value: unknown): unknown {
  return deserialize(serialize(value), { createSignal: (inner) => signal(inner) });
}

describe("serializer pair formats", () => {
  it("writes flat key and value items for objects and maps", () => {
    expect(serialize({ nested: { a: 1 }, when: new Date(0) })).toBe(
      '["obj2",0,["nested",["obj2",1,["a",1]],"when",["date",0]]]',
    );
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

describe("serializer plain JSON form", () => {
  it("writes plain objects and arrays as plain JSON", () => {
    expect(serialize({ items: [{ i: 1 }, { i: 2 }], title: "x" })).toBe(
      '["json",{"items":[{"i":1},{"i":2}],"title":"x"}]',
    );
    expect(serialize([1, "a", [true]])).toBe('["json",[1,"a",[true]]]');
    expect(deserialize('["json",{"a":[1,2]}]')).toEqual({ a: [1, 2] });
  });

  it("keeps the tagged form for values plain JSON changes", () => {
    const shared = { n: 1 };
    const decodedShared = roundtrip([shared, shared]) as { n: number }[];
    expect(decodedShared[0]).toBe(decodedShared[1]);
    expect(serialize({ missing: undefined })).toContain('"obj2"');
    expect(serialize({ z: -0 })).toContain('"obj2"');
    expect(serialize({ z: Number.NaN })).toContain('"obj2"');
    expect(serialize([undefined])).toBe('["arr",0,[["undef"]]]');
    expect(roundtrip([undefined, null])).toEqual([undefined, null]);
    const mixed: unknown[] = [undefined];
    mixed.length = 3;
    mixed[2] = null;
    expect(serialize(mixed)).toBe('["arr",0,[["undef"],null,null]]');
    expect(roundtrip(mixed)).toEqual([undefined, null, null]);
    const sparse: unknown[] = [];
    sparse.length = 1;
    expect(serialize(sparse)).toBe('["arr",0,[null]]');
    expect(() => serialize({ toJSON: () => ({ x: 1 }) })).toThrow("a function is not serializable");
    const withToJson: unknown[] = [1];
    Object.defineProperty(withToJson, "toJSON", { value: () => [2] });
    expect(serialize(withToJson)).toBe('["arr",0,[1]]');
    const hiddenToJson: Record<string, unknown> = { x: 1 };
    Object.defineProperty(hiddenToJson, "toJSON", { value: () => ({ x: 2 }) });
    expect(serialize(hiddenToJson)).toBe('["obj2",0,["x",1]]');
  });

  it("keeps plain and shared forms past the seen-object threshold", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ i }));
    expect(serialize({ items })).toContain('"json"');
    expect(roundtrip({ items })).toEqual({ items });
    const shared = { n: 1 },
      decoded = roundtrip([...items, shared, shared]) as { n?: number }[];
    expect(decoded.at(-1)).toBe(decoded.at(-2));
  });

  it("enforces max depth on the plain JSON form", () => {
    const text = serialize({ x: { y: 1 } });
    expect(deserialize(text, { maxDepth: 2 })).toEqual({ x: { y: 1 } });
    expect(() => deserialize(text, { maxDepth: 1 })).toThrow(
      "exceeds the serializer max depth of 1",
    );
    expect(() => deserialize('["json",[1,[2]]]', { maxDepth: 1 })).toThrow(
      "exceeds the serializer max depth of 1",
    );
    expect(deserialize('["json",[]]', { maxDepth: 0 })).toEqual([]);
  });

  it("rejects a plain JSON form without an object or array value", () => {
    expect(() => deserialize('["json",42]')).toThrow(
      "encoded value does not match the serializer format",
    );
    expect(() => deserialize('["json",null]')).toThrow(
      "encoded value does not match the serializer format",
    );
  });
});

describe("malformed serializer payloads", () => {
  const format = "encoded value does not match the serializer format";

  it("rejects dates outside the representable range", () => {
    expect(deserialize('["date",8640000000000000]')).toEqual(new Date(8_640_000_000_000_000));
    expect(deserialize('["date",-8640000000000000]')).toEqual(new Date(-8_640_000_000_000_000));
    expect(() => deserialize('["date",8640000000000001]')).toThrow(format);
    expect(() => deserialize('["date",-8640000000000001]')).toThrow(format);
  });

  it("rejects invalid regular expressions as format errors", () => {
    expect(() => deserialize('["regexp","(",""]')).toThrow(format);
    expect(() => deserialize('["regexp","a","gg"]')).toThrow(format);
    expect(() => deserialize('["regexp","a","z"]')).toThrow(format);
    expect(deserialize('["regexp","a+","giu"]')).toEqual(/a+/giu);
  });

  it("rejects non-canonical bigint text", () => {
    expect(deserialize('["bigint","0"]')).toBe(0n);
    expect(deserialize('["bigint","-10"]')).toBe(-10n);
    expect(() => deserialize('["bigint","-0"]')).toThrow(format);
    expect(() => deserialize('["bigint","007"]')).toThrow(format);
  });

  it("rejects duplicate container ids instead of rebinding refs", () => {
    expect(() =>
      deserialize('["arr",0,[["obj2",1,["a",1]],["obj2",1,["b",2]],["ref",1]]]'),
    ).toThrow(format);
    expect(() => deserialize('["arr",0,[["arr",0,[]]]]')).toThrow(format);
  });

  it("rejects duplicate object keys, map keys, and set values", () => {
    expect(() => deserialize('["obj2",0,["a",1,"a",2]]')).toThrow(format);
    expect(() => deserialize('["obj",0,[["a",1],["a",2]]]')).toThrow(format);
    expect(() => deserialize('["map2",0,["a",1,"a",2]]')).toThrow(format);
    expect(() => deserialize('["map",0,[["a",1],["a",2]]]')).toThrow(format);
    expect(() => deserialize('["set",0,[1,1]]')).toThrow(format);
    expect(() => deserialize('["set",0,[["num","NaN"],["num","NaN"]]]')).toThrow(format);
  });

  it("rejects a maxDepth that would silently disable the bound", () => {
    for (const maxDepth of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, -1]) {
      expect(() => serialize({ a: 1 }, { maxDepth })).toThrow(
        "serializer maxDepth must be a non-negative integer",
      );
      expect(() => deserialize('["json",{"a":1}]', { maxDepth })).toThrow(
        "serializer maxDepth must be a non-negative integer",
      );
    }
  });
});
