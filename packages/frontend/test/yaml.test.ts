import { describe, expect, it } from "vite-plus/test";
import { parseYaml } from "../src/build/yaml.ts";

describe("parseYaml", () => {
  it("parses a flat mapping of scalars", () => {
    const value = parseYaml(
      [
        "name: Maya",
        "count: 42",
        "ratio: 1.5",
        "negative: -3",
        "scientific: 1e3",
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
    expect(() => parseYaml("", "empty.yaml")).toThrow("the document is empty (empty.yaml line 1)");
    expect(() => parseYaml("---\n# only a comment\n", "empty.yaml")).toThrow(
      "the document is empty",
    );
  });

  it("rejects tabs, duplicate keys, and missing values with file and line", () => {
    expect(() => parseYaml("name:\n\trole: editor\n", "tab.yaml")).toThrow(
      "tabs are not supported for indentation (tab.yaml line 2)",
    );
    expect(() => parseYaml("name: a\nname: b\n", "dup.yaml")).toThrow(
      'duplicate key "name" (dup.yaml line 2)',
    );
    expect(() => parseYaml("name:\nrole: editor\n", "missing.yaml")).toThrow(
      'key "name" has no value (missing.yaml line 1)',
    );
    expect(() => parseYaml("name:", "missing.yaml")).toThrow('key "name" has no value');
    expect(() => parseYaml("-\n", "missing.yaml")).toThrow("sequence item has no value");
    expect(() => parseYaml("- a\n-\n", "missing.yaml")).toThrow("sequence item has no value");
  });

  it("rejects malformed lines and indentation", () => {
    expect(() => parseYaml("name: a\njust text\n", "bad.yaml")).toThrow(
      'expected "key: value", got "just text" (bad.yaml line 2)',
    );
    expect(() => parseYaml("name:a\n", "bad.yaml")).toThrow('expected a space after ":"');
    expect(() => parseYaml("name: a\n  role: editor\n", "bad.yaml")).toThrow(
      "unexpected indentation (bad.yaml line 2)",
    );
    expect(() => parseYaml("- a\n  - b\n", "bad.yaml")).toThrow("unexpected indentation");
    expect(() => parseYaml("- a\nname: b\n", "bad.yaml")).toThrow(
      'expected a "- " sequence item, got "name: b"',
    );
    expect(() => parseYaml("scalar\nmore\n", "bad.yaml")).toThrow(
      "a scalar document is a single line",
    );
    expect(() => parseYaml("name: a\n  nested: b\nrole: c\n", "bad.yaml")).toThrow(
      "unexpected indentation",
    );
    expect(() => parseYaml("  name: a\nrole: b\n", "bad.yaml")).toThrow(
      "unexpected indentation (bad.yaml line 2)",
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
      "invalid double-quoted string",
    );
    expect(() => parseYaml("title: 'unterminated\n", "quote.yaml")).toThrow(
      "invalid single-quoted string",
    );
    expect(() => parseYaml("title: a: b\n", "colon.yaml")).toThrow(
      'plain scalars must not contain ": "',
    );
  });
});
