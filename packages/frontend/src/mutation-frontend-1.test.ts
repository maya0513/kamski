import { signal } from "@preact/signals";
import { describe, expect, it } from "vite-plus/test";
import { firstPathSegment } from "./escape.ts";
import { deserialize, isSerializeError, serialize } from "./serializer.ts";
import { createSerializeError } from "./serializer-format.ts";

const FORMAT =
  "encoded value does not match the serializer format: the payload was not produced by serialize(), or it was truncated";

describe("escape path segments", () => {
  it("returns an empty first segment for a slash-only path", () => {
    expect(firstPathSegment("///")).toBe("");
    expect(firstPathSegment("")).toBe("");
  });
});

describe("deserialize depth budgets for empty containers", () => {
  it("accepts an empty json object at max depth zero", () => {
    expect(deserialize('["json",{}]', { maxDepth: 0 })).toEqual({});
    expect(deserialize('["json",[]]', { maxDepth: 0 })).toEqual([]);
  });

  it("accepts empty encoded containers at max depth zero", () => {
    expect(deserialize('["arr",0,[]]', { maxDepth: 0 })).toEqual([]);
    expect(deserialize('["obj2",0,[]]', { maxDepth: 0 })).toEqual({});
    expect(deserialize('["map2",0,[]]', { maxDepth: 0 })).toEqual(new Map());
    expect(deserialize('["set",0,[]]', { maxDepth: 0 })).toEqual(new Set());
  });
});

describe("deserialize container shapes", () => {
  it("rejects a container node with a fourth element", () => {
    expect(() => deserialize('["arr",0,[],1]')).toThrow(FORMAT);
    expect(() => deserialize('["arr",0]')).toThrow(FORMAT);
  });

  it("rejects pair entries that are not pairs", () => {
    expect(() => deserialize('["obj",0,[["k",1,2]]]')).toThrow(FORMAT);
    expect(() => deserialize('["obj",0,[["k"]]]')).toThrow(FORMAT);
    expect(() => deserialize('["map",0,[["k",1,2]]]')).toThrow(FORMAT);
    expect(() => deserialize('["map",0,["ab"]]')).toThrow(FORMAT);
    expect(() => deserialize('["map",0,[1]]')).toThrow(FORMAT);
  });

  it("resolves self references in pair objects and pair maps", () => {
    const object = deserialize('["obj",0,[["self",["ref",0]]]]') as Record<string, unknown>;
    expect(object.self).toBe(object);
    const map = deserialize('["map",0,[[["ref",0],1]]]') as Map<unknown, unknown>;
    expect(map.get(map)).toBe(1);
  });
});

describe("deserialize leaf shapes", () => {
  it("rejects leaf nodes with extra elements", () => {
    for (const text of [
      '["undef",1]',
      '["bigint","1","extra"]',
      '["num","NaN","extra"]',
      '["date",0,"extra"]',
      '["regexp","a","g","extra"]',
      '["json",[1],"extra"]',
      '["ref",0,"extra"]',
      '["signal",1,"extra"]',
    ]) {
      expect(() => deserialize(text, { createSignal: (inner) => inner })).toThrow(FORMAT);
    }
  });

  it("rejects a three-element node with an unknown tag", () => {
    expect(() => deserialize('["foo","a","g"]')).toThrow(FORMAT);
    expect(() => deserialize('["foo",[1]]')).toThrow(FORMAT);
  });

  it("rejects bigint text with surrounding junk as a format error", () => {
    expect(() => deserialize('["bigint","a1"]')).toThrow(FORMAT);
    expect(() => deserialize('["bigint","1a"]')).toThrow(FORMAT);
    expect(deserialize('["bigint","-12"]')).toBe(-12n);
  });
});

describe("serialize error shape", () => {
  it("omits the cause property when no cause is given", () => {
    expect(Object.hasOwn(createSerializeError("message"), "cause")).toBe(false);
    const cause = new Error("inner");
    expect(createSerializeError("message", cause).cause).toBe(cause);
  });

  it("only recognizes serialize errors that are Error instances", () => {
    expect(isSerializeError({ kind: "serialize" })).toBe(false);
    expect(isSerializeError(null)).toBe(false);
    expect(isSerializeError(createSerializeError("message"))).toBe(true);
  });

  it("names a custom-prototype object in the refusal", () => {
    expect(() => serialize(Object.create({}))).toThrow(
      "an object with a custom prototype is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal",
    );
  });
});

describe("serialize depth accounting", () => {
  it("counts a sparse array as a container level", () => {
    const sparse: unknown[] = [];
    sparse.length = 1;
    expect(() => serialize(sparse, { maxDepth: 0 })).toThrow(
      "encoded nesting exceeds the serializer max depth of 0",
    );
    expect(serialize(sparse, { maxDepth: 1 })).toBe('["arr",0,[null]]');
  });

  it("counts nested containers inside arrays", () => {
    expect(() => serialize([[new Map()]], { maxDepth: 1 })).toThrow(
      "encoded nesting exceeds the serializer max depth of 1",
    );
    expect(serialize([[new Map()]], { maxDepth: 2 })).toBe('["arr",0,[["arr",1,[["map2",2,[]]]]]]');
  });

  it("counts a signal by its inner value", () => {
    expect(serialize(signal([1]))).toBe('["signal",["arr",0,[1]]]');
    expect(serialize(signal([1]), { maxDepth: 2 })).toBe('["signal",["arr",0,[1]]]');
    const decorated = signal(1) as ReturnType<typeof signal<number>> & { extra?: unknown };
    decorated.extra = [[1]];
    expect(serialize(decorated, { maxDepth: 1 })).toBe('["signal",1]');
    expect(() => serialize(signal(signal(1)), { maxDepth: 1 })).toThrow(
      "encoded nesting exceeds the serializer max depth of 1",
    );
  });

  it("accepts empty containers at max depth zero", () => {
    expect(serialize(new Map(), { maxDepth: 0 })).toBe('["map2",0,[]]');
    expect(serialize([], { maxDepth: 0 })).toBe('["json",[]]');
    expect(serialize({}, { maxDepth: 0 })).toBe('["json",{}]');
  });

  it("does not take the plain json path for an array with extra properties", () => {
    const value = [1] as number[] & { extra?: number };
    value.extra = 2;
    expect(serialize(value)).toBe('["arr",0,[1]]');
  });
});
