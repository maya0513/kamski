import { describe, expect, it } from "vite-plus/test";
import { escapeAttr, escapeText, escapeXml } from "./escape.ts";

describe("escapeText", () => {
  it("escapes each markup character on its own", () => {
    expect(escapeText("&")).toBe("&amp;");
    expect(escapeText("<")).toBe("&lt;");
    expect(escapeText(">")).toBe("&gt;");
  });

  it("escapes every occurrence in body text", () => {
    expect(escapeText("a<b>c&d")).toBe("a&lt;b&gt;c&amp;d");
    expect(escapeText("<<>>&&")).toBe("&lt;&lt;&gt;&gt;&amp;&amp;");
    expect(escapeText("&amp;")).toBe("&amp;amp;");
    expect(escapeText("&<")).toBe("&amp;&lt;");
  });

  it("leaves quotes and other characters unchanged in body text", () => {
    expect(escapeText("")).toBe("");
    expect(escapeText("plain text")).toBe("plain text");
    expect(escapeText(`"double" and 'single'`)).toBe(`"double" and 'single'`);
    expect(escapeText("a/b?c=d#e")).toBe("a/b?c=d#e");
    expect(escapeText("café \u{1F600}")).toBe("café \u{1F600}");
    expect(escapeText("\u0000\t\n")).toBe("\u0000\t\n");
  });
});

describe("escapeAttr", () => {
  it("escapes double quotes on top of the body characters", () => {
    expect(escapeAttr('"')).toBe("&quot;");
    expect(escapeAttr('a"b')).toBe("a&quot;b");
    expect(escapeAttr('"<&>"')).toBe("&quot;&lt;&amp;&gt;&quot;");
    expect(escapeAttr("&")).toBe("&amp;");
    expect(escapeAttr("<")).toBe("&lt;");
    expect(escapeAttr(">")).toBe("&gt;");
  });

  it("leaves single quotes and other characters unchanged in attribute values", () => {
    expect(escapeAttr("")).toBe("");
    expect(escapeAttr("plain")).toBe("plain");
    expect(escapeAttr("'single' `tick` a=b")).toBe("'single' `tick` a=b");
    expect(escapeAttr("https://example.com/?a=1&b=2")).toBe("https://example.com/?a=1&amp;b=2");
  });
});

describe("escapeXml", () => {
  it("removes every XML-forbidden control character", () => {
    const forbidden = [
      ...Array.from({ length: 9 }, (_, code) => code),
      11,
      12,
      ...Array.from({ length: 18 }, (_, index) => 14 + index),
      127,
    ];
    for (const code of forbidden) {
      expect(escapeXml(String.fromCodePoint(code))).toBe("");
      expect(escapeXml(`a${String.fromCodePoint(code)}b`)).toBe("ab");
    }
  });

  it("keeps tab, newline, carriage return, and ordinary characters", () => {
    expect(escapeXml("\t\n\r")).toBe("\t\n\r");
    expect(escapeXml(" ~\u0080café \u{1F600}")).toBe(" ~\u0080café \u{1F600}");
    expect(escapeXml("")).toBe("");
  });

  it("escapes markup and quotes after removing forbidden characters", () => {
    expect(escapeXml('a"b<c>&d')).toBe("a&quot;b&lt;c&gt;&amp;d");
    expect(escapeXml('\u0000<&\u001F>"')).toBe("&lt;&amp;&gt;&quot;");
    expect(escapeXml("'single'")).toBe("'single'");
  });
});
