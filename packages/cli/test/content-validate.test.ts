import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  collectReferences,
  schemaDescriptionOf,
  validateEntryData,
} from "../src/build/content-validate.ts";
import { reference } from "@kamski-js/frontend/content";

describe("validateEntryData", () => {
  it("accepts a Standard Schema validator and formats its issues", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => {
          const record = value as Record<string, unknown>;
          return typeof record.title === "string"
            ? { value: { title: record.title } }
            : {
                issues: [
                  { message: "title is required", path: ["title"] },
                  { message: "nested problem", path: [{ key: "meta" }, { key: 0 }] },
                  { message: "root problem" },
                ],
              };
        },
      },
    };
    expect(
      validateEntryData({ collection: "posts", file: "a.md", schema, value: { title: "x" } }),
    ).toEqual({ title: "x" });
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow(
      'kamski content: collection "posts" entry failed validation:\n' +
        "  a.md: title: title is required\n" +
        "  a.md: meta[0]: nested problem\n" +
        "  a.md: root problem",
    );
  });

  it("rejects async Standard Schema validators and malformed results", () => {
    const asyncSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: async (value: unknown) => ({ value }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: asyncSchema, value: {} }),
    ).toThrow("validates asynchronously");
    const malformed = {
      "~standard": { version: 1 as const, vendor: "test", validate: () => 42 },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: malformed, value: {} }),
    ).toThrow("invalid Standard Schema result");
    const noValue = {
      "~standard": { version: 1 as const, vendor: "test", validate: () => ({}) },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: noValue, value: {} }),
    ).toThrow("invalid Standard Schema result");
    const oddIssues = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ issues: ["plain string issue"] }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: oddIssues, value: {} }),
    ).toThrow("a.md: plain string issue");
  });

  it("rejects non-object output and non-JSON output", () => {
    const arraySchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: [1, 2] }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: arraySchema, value: {} }),
    ).toThrow("entry data must be an object");
    const dateSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: { at: new Date(0) } }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: dateSchema, value: {} }),
    ).toThrow(/a\.md: at: schema output must be JSON data/u);
    const undefinedSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: { maybe: undefined } }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: undefinedSchema, value: {} }),
    ).toThrow(/a\.md: maybe: schema output must be JSON data.*got undefined/u);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const circularSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: circular }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: circularSchema, value: {} }),
    ).toThrow("without circular references");
    const nanSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: { score: Number.NaN } }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: nanSchema, value: {} }),
    ).toThrow("schema output must be JSON data");
  });
});

describe("validateEntryData schemas", () => {
  it("checks unknown keys through nested descriptions", () => {
    const meta = v.object({ description: v.string() });
    const items = v.array(v.object({ name: v.string() }));
    const maybe = v.optional(v.object({ flag: v.boolean() }));
    const choice = v.union([v.object({ a: v.string() }), v.object({ b: v.string() })]);
    const schema = v.object({ meta, items, maybe, choice });
    expect(() =>
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: {
          meta: { description: "d", extra: 1 },
          items: [{ name: "x", nope: true }],
          maybe: { flag: true, stray: 1 },
          choice: { a: "x", unchecked: 1 },
        },
      }),
    ).toThrow(/meta\.extra[\s\S]*items\[0\]\.nope[\s\S]*maybe\.stray/u);
    expect(
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: { meta: { description: "d" }, items: [], choice: { b: "y" } },
      }),
    ).toEqual({ meta: { description: "d" }, items: [], choice: { b: "y" } });
  });

  it("rejects schemas without a usable validator", () => {
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: {}, value: {} }),
    ).toThrow("schema must be a v.* schema or a Standard Schema validator");
    const brokenRunAt = {
      "~standard": { version: 1 as const, vendor: "test", validate: () => ({ value: {} }) },
      runAt: () => 42,
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: brokenRunAt, value: {} }),
    ).toThrow("invalid validation result");
    const oddKamskiIssues = {
      "~standard": { version: 1 as const, vendor: "test", validate: () => ({ value: {} }) },
      runAt: () => ({ ok: false, issues: ["plain"] }),
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: oddKamskiIssues, value: {} }),
    ).toThrow("a.md: plain");
  });
});

describe("validateEntryData edges", () => {
  it("skips unknown-key checks where the value shape already mismatches", () => {
    const items = v.array(v.object({ name: v.string() }));
    const meta = v.object({ description: v.string() });
    const schema = v.object({ items, meta });
    expect(() =>
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: { items: "nope", meta: "nope" },
      }),
    ).toThrow(/items: /u);
  });

  it("accepts nested arrays, null-prototype objects, and shared references in output", () => {
    const shared = { name: "shared" };
    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto.flag = true;
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({
          value: { list: [[1, "two", null]], meta: nullProto, first: shared, second: shared },
        }),
      },
    };
    const output = validateEntryData({ collection: "posts", file: "a.md", schema, value: {} });
    expect(output.list).toEqual([[1, "two", null]]);
  });

  it("rejects function values in schema output", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: { run: () => 1 } }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow(/run: schema output must be JSON data.*got function/u);
  });

  it("ignores malformed issue paths from Standard Schema validators", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({
          issues: [
            { message: "odd path", path: "title" },
            { message: "odd segment", path: [{ key: { nested: true } }, "title"] },
          ],
        }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow(/a\.md: odd path[\s\S]*a\.md: title: odd segment/u);
  });

  it("treats schemas without a usable description as undescribed", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
      },
      description: { kind: "mystery" },
    };
    expect(
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: { anything: true },
      }),
    ).toEqual({ anything: true });
  });
});

describe("validateEntryData malformed schemas", () => {
  it("rejects schemas that are not validators at all", () => {
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: "nope", value: {} }),
    ).toThrow("schema must be a v.* schema or a Standard Schema validator");
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: null, value: {} }),
    ).toThrow("schema must be a v.* schema or a Standard Schema validator");
    const noIssues = { runAt: () => ({ ok: false }) };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: noIssues, value: {} }),
    ).toThrow("entry failed validation");
  });

  it("accepts an explicitly undefined optional field", () => {
    const meta = v.optional(v.object({ flag: v.boolean() }));
    const schema = v.object({ title: v.string(), meta });
    expect(
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: { title: "x", meta: undefined },
      }),
    ).toEqual({ title: "x" });
  });
});

describe("schemaDescriptionOf and collectReferences", () => {
  it("returns no description for non-object schemas", () => {
    expect(schemaDescriptionOf("nope")).toBeUndefined();
    expect(schemaDescriptionOf(null)).toBeUndefined();
    expect(schemaDescriptionOf(42)).toBeUndefined();
    const callable = Object.assign(() => ({}), {
      description: { kind: "object", shape: {} },
    });
    expect(schemaDescriptionOf(callable)).toEqual({ kind: "object", shape: {} });
  });

  it("collects no references from mismatched value shapes", () => {
    const list = schemaDescriptionOf(v.array(reference("authors")));
    expect(collectReferences(list, "maya")).toEqual([]);
    const record = schemaDescriptionOf(v.object({ author: reference("authors") }));
    expect(collectReferences(record, "maya")).toEqual([]);
    expect(collectReferences(record, { author: { collection: "authors", id: "maya" } })).toEqual([
      { collection: "authors", id: "maya", path: ["author"] },
    ]);
  });

  it("deduplicates references collected through union options", () => {
    const choice = schemaDescriptionOf(v.union([reference("authors"), reference("authors")]));
    expect(collectReferences(choice, { collection: "authors", id: "maya" })).toEqual([
      { collection: "authors", id: "maya", path: [] },
    ]);
  });
});

describe("validateEntryData result shapes", () => {
  it("accepts a Standard Schema result with an empty issue list", () => {
    const seen: unknown[] = [];
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown, path: unknown) => {
          seen.push(path);
          return { issues: [], value: { title: "x" } };
        },
      },
    };
    expect(validateEntryData({ collection: "posts", file: "a.md", schema, value: {} })).toEqual({
      title: "x",
    });
    expect(seen).toEqual([[]]);
  });

  it("names the nested field holding a non-JSON value", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ value: { meta: { run: () => 1 } } }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow("a.md: meta.run: schema output must be JSON data");
  });

  it("reports a failed kamski schema without issues as a bare validation error", () => {
    const schema = { runAt: () => ({ ok: false }) };
    let message = "";
    try {
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toBe('kamski content: collection "posts" entry failed validation:\n');
  });
});
