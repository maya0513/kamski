import { describe, expect, it } from "vite-plus/test";
import { parseYaml } from "../src/build/yaml.ts";

describe("parseYaml", () => {
  it("keeps prototype-named keys as own keys", () => {
    const value = parseYaml("__proto__: a\nconstructor: b\n", "x.yaml") as Record<string, unknown>;
    expect(Object.hasOwn(value, "__proto__")).toBe(true);
    expect(value["__proto__"]).toBe("a");
    expect(value.constructor).toBe("b");
  });
  it("parses a flat mapping of scalars", () => {
    const value = parseYaml(
      [
        "name: Maya",
        "count: 42",
        "ratio: 1.5",
        "negative: -3",
        "scientific: 1e3",
        "signed: 1e+3",
        "small: 1e-3",
        "big: 1e33",
        "ratio2: 1.25",
        "fraction: .25",
        "dotted: .a",
        "draft: false",
        "published: true",
        "note: null",
        "tilde: ~",
        "date: 2026-12-01",
        "code: a1",
        "",
      ].join("\n"),
      "author.yaml",
    );
    expect(value).toEqual({
      name: "Maya",
      count: 42,
      ratio: 1.5,
      negative: -3,
      scientific: 1000,
      signed: 1000,
      small: 0.001,
      big: 1e33,
      ratio2: 1.25,
      fraction: 0.25,
      dotted: ".a",
      draft: false,
      published: true,
      note: null,
      tilde: null,
      date: "2026-12-01",
      code: "a1",
    });
  });

  it("parses quoted strings, comments, and a document marker", () => {
    const value = parseYaml(
      [
        "---",
        "# leading comment",
        String.raw`title: "a \"quoted\" title" # trailing comment`,
        "sub: 'it''s'",
        "hash: value # not part",
        "kept: value#kept",
        'quotedHash: "a # b"',
        "singleHash: 'a # b'",
        "",
      ].join("\n"),
      "doc.yaml",
    );
    expect(value).toEqual({
      title: 'a "quoted" title',
      sub: "it's",
      hash: "value",
      kept: "value#kept",
      quotedHash: "a # b",
      singleHash: "a # b",
    });
  });

  it("parses nested mappings and sequences", () => {
    const value = parseYaml(
      [
        "author:",
        "  name: Maya",
        "  links:",
        "    site: https://example.invalid",
        "tags:",
        "  - intro",
        "  - notes",
        "scores:",
        "- 1",
        "- 2",
        "next: after",
        "",
      ].join("\n"),
      "nested.yaml",
    );
    expect(value).toEqual({
      author: { name: "Maya", links: { site: "https://example.invalid" } },
      tags: ["intro", "notes"],
      scores: [1, 2],
      next: "after",
    });
  });

  it("parses sequences of mappings and nested blocks", () => {
    const value = parseYaml(
      [
        "items:",
        "  - name: first",
        "    weight: 1",
        "  - name: second",
        "    weight: 2",
        "groups:",
        "  -",
        "    - a",
        "    - b",
        "  - plain",
        "",
      ].join("\n"),
      "seq.yaml",
    );
    expect(value).toEqual({
      items: [
        { name: "first", weight: 1 },
        { name: "second", weight: 2 },
      ],
      groups: [["a", "b"], "plain"],
    });
  });

  it("parses a top-level sequence and a top-level scalar", () => {
    expect(parseYaml("- a\n- b\n", "list.yaml")).toEqual(["a", "b"]);
    expect(parseYaml("just a scalar\n", "scalar.yaml")).toBe("just a scalar");
    expect(parseYaml("a b:c\n", "scalar.yaml")).toBe("a b:c");
  });

  it("tolerates CRLF line endings and blank lines", () => {
    expect(parseYaml("name: Maya\r\n\r\nrole: editor\r\n", "crlf.yaml")).toEqual({
      name: "Maya",
      role: "editor",
    });
  });
});

describe("parseYaml errors", () => {
  it("rejects empty documents", () => {
    expect(() => parseYaml("", "empty.yaml")).toThrow(
      "the document is empty: write a mapping, a sequence, or a scalar (empty.yaml line 1)",
    );
    expect(() => parseYaml("---\n# only a comment\n", "empty.yaml")).toThrow(
      "the document is empty",
    );
  });

  it("rejects tabs, duplicate keys, and missing values with file and line", () => {
    expect(() => parseYaml("name:\n\trole: editor\n", "tab.yaml")).toThrow(
      "indentation must use spaces: tabs are not supported (tab.yaml line 2)",
    );
    expect(() => parseYaml("name: a\nname: b\n", "dup.yaml")).toThrow(
      'duplicate key "name": keep one of the two entries (dup.yaml line 2)',
    );
    expect(() => parseYaml("name:\nrole: editor\n", "missing.yaml")).toThrow(
      'key "name" has no value: write a value after ":", or nest a block under it (missing.yaml line 1)',
    );
    expect(() => parseYaml("name:", "missing.yaml")).toThrow('key "name" has no value');
    expect(() => parseYaml("-\n", "missing.yaml")).toThrow("sequence item has no value");
    expect(() => parseYaml("- a\n-\n", "missing.yaml")).toThrow("sequence item has no value");
  });

  it("rejects malformed lines and indentation", () => {
    expect(() => parseYaml("name: a\njust text\n", "bad.yaml")).toThrow(
      'expected a "key: value" line (bad.yaml line 2)',
    );
    expect(() => parseYaml("name:a\n", "bad.yaml")).toThrow('expected a space after ":"');
    expect(() => parseYaml("name: a\n  role: editor\n", "bad.yaml")).toThrow(
      "indentation does not match the surrounding block",
    );
    expect(() => parseYaml("- a\n  - b\n", "bad.yaml")).toThrow(
      "indentation does not match the surrounding block",
    );
    expect(() => parseYaml("- a\nname: b\n", "bad.yaml")).toThrow('expected a "- " sequence item');
    expect(() => parseYaml("scalar\nmore\n", "bad.yaml")).toThrow(
      "a scalar document is a single line",
    );
    expect(() => parseYaml("name: a\n  nested: b\nrole: c\n", "bad.yaml")).toThrow(
      "indentation does not match the surrounding block",
    );
    expect(() => parseYaml("  name: a\nrole: b\n", "bad.yaml")).toThrow(
      "indentation does not match the surrounding block",
    );
  });

  it("rejects unsupported constructs and bad scalars", () => {
    expect(() => parseYaml("tags: [a, b]\n", "flow.yaml")).toThrow(
      'unsupported YAML construct starting with "["',
    );
    expect(() => parseYaml("meta: {a: 1}\n", "flow.yaml")).toThrow(
      'unsupported YAML construct starting with "{"',
    );
    expect(() => parseYaml("body: |\n  text\n", "block.yaml")).toThrow(
      'unsupported YAML construct starting with "|"',
    );
    expect(() => parseYaml("ref: *anchor\n", "anchor.yaml")).toThrow(
      'unsupported YAML construct starting with "*"',
    );
    expect(() => parseYaml('title: "unterminated\n', "quote.yaml")).toThrow(
      "the double-quoted string is not closed",
    );
    expect(() => parseYaml("title: 'unterminated\n", "quote.yaml")).toThrow(
      "the single-quoted string is not closed",
    );
    expect(() => parseYaml("title: a: b\n", "colon.yaml")).toThrow(
      'plain scalars must not contain ": "',
    );
  });
});

describe("parseYaml quoted hashes and spacing", () => {
  it("keeps hashes inside quoted strings that contain escaped quotes", () => {
    const value = parseYaml(
      [
        String.raw`double: "a\" # b"`,
        "single: 'it''s # here'",
        "empty: '' # comment",
        "plain: 'a' # comment",
        "tight: value #comment",
        "",
      ].join("\n"),
      "quoted.yaml",
    );
    expect(value).toEqual({
      double: 'a" # b',
      single: "it's # here",
      empty: "",
      plain: "a",
      tight: "value",
    });
  });

  it("trims trailing space from a scalar document and sequence items", () => {
    expect(parseYaml("hello   \n", "scalar.yaml")).toBe("hello");
    expect(parseYaml("-  a\n- b\n", "list.yaml")).toEqual(["a", "b"]);
  });

  it("reads a nested scalar before a dedented key", () => {
    expect(parseYaml("a:\n  hello\nb: 2\n", "nested.yaml")).toEqual({ a: "hello", b: 2 });
  });

  it("rejects a valueless sequence item before the next item", () => {
    expect(() => parseYaml("-\n- a\n", "missing.yaml")).toThrow(
      "sequence item has no value: write a value after",
    );
  });

  it("treats an indented document marker as a scalar line", () => {
    expect(() => parseYaml("  ---\ntitle: a\n", "doc.yaml")).toThrow(
      "indentation does not match the surrounding block",
    );
  });
});

describe("parseYaml lone quotes", () => {
  it("rejects a single quote as a value", () => {
    expect(() => parseYaml("name: '\n", "bad.yaml")).toThrow(
      "the single-quoted string is not closed (bad.yaml line 1)",
    );
  });
});
