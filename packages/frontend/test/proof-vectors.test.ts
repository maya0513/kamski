import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { deserialize, isSerializeError, serialize } from "../src/serializer.ts";

interface SerializerCase {
  value: unknown;
  tokens: unknown[];
  fuel: number;
  depth: number;
  decoded: { value: unknown; rest: unknown[] } | null;
}

const vectors = JSON.parse(
  readFileSync(new URL("../../../proofs/vectors.json", import.meta.url), "utf8"),
) as { serializer: SerializerCase[] };

describe("serializer proof vectors", () => {
  it("carries the declared cases from the Lean model", () => {
    expect(vectors.serializer.length).toBeGreaterThan(0);
  });

  it("decodes each encoded value back to itself in the model", () => {
    for (const entry of vectors.serializer) {
      expect(entry.decoded).toEqual({ rest: [], value: entry.value });
      expect(entry.tokens.length).toBeGreaterThan(0);
      expect(entry.fuel).toBeGreaterThan(entry.depth);
    }
  });

  it("roundtrips each value at its declared depth and refuses one level less", () => {
    for (const entry of vectors.serializer) {
      const text = serialize(entry.value, { maxDepth: entry.depth });
      expect(deserialize(text, { maxDepth: entry.depth })).toEqual(entry.value);
      const encodeFailure: unknown = (() => {
        try {
          serialize(entry.value, { maxDepth: entry.depth - 1 });
          return null;
        } catch (error) {
          return error;
        }
      })();
      expect(isSerializeError(encodeFailure)).toBe(true);
      const decodeFailure: unknown = (() => {
        try {
          deserialize(text, { maxDepth: entry.depth - 1 });
          return null;
        } catch (error) {
          return error;
        }
      })();
      expect(isSerializeError(decodeFailure)).toBe(true);
    }
  });
});
