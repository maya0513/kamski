import type { parseSync } from "vite";
import { describe, expect, it, vi } from "vite-plus/test";
import { isNode } from "./build/ast-node.ts";
import { parseModuleProgram } from "./build/parse-module.ts";

const oxc = vi.hoisted(() => ({ labelLess: false }));

vi.mock("vite", async (importOriginal) => {
  const actual = await importOriginal<{ parseSync: typeof parseSync }>();
  return {
    ...actual,
    parseSync: (filename: string, code: string, options: Record<string, unknown>) =>
      oxc.labelLess
        ? { errors: [{ labels: [], message: "label-less failure" }], program: { body: [] } }
        : actual.parseSync(filename, code, options),
  };
});

describe("parseModuleProgram", () => {
  it("parses each dialect the extension names", () => {
    expect(parseModuleProgram("const a = <string>b;", "x.ts").type).toBe("Program");
    expect(parseModuleProgram("const a = <div />;", "x.tsx").type).toBe("Program");
    expect(parseModuleProgram('import x from "./y"; export default x;', "x.cjs").type).toBe(
      "Program",
    );
    expect(parseModuleProgram('import source x from "./y";', "x.ts").type).toBe("Program");
  });

  it("does not keep parenthesized expression nodes", () => {
    const program = parseModuleProgram("const a = (1 + 2) * 3;", "x.ts");
    expect(JSON.stringify(program)).not.toContain("ParenthesizedExpression");
    expect(JSON.stringify(program)).toContain('"left":{"type":"BinaryExpression"');
  });

  it("throws the first parse error with its position", () => {
    expect(() => parseModuleProgram("const = ;", "x.ts")).toThrow("Unexpected token (1:6)");
    expect(() => parseModuleProgram("const a = 1;\nconst = ;", "x.ts")).toThrow(
      "Unexpected token (2:6)",
    );
  });

  it("throws a label-less parse error by message alone", () => {
    oxc.labelLess = true;
    try {
      expect(() => parseModuleProgram("const a = 1;", "x.ts")).toThrow("label-less failure");
    } finally {
      oxc.labelLess = false;
    }
  });
});

describe("isNode", () => {
  it("accepts only objects carrying a string type", () => {
    expect(isNode({ type: "Program" })).toBe(true);
    expect(isNode({ type: 1 })).toBe(false);
    expect(isNode({})).toBe(false);
    expect(isNode(null)).toBe(false);
    expect(isNode("Program")).toBe(false);
    expect(isNode(1)).toBe(false);
    expect(isNode(undefined)).toBe(false);
  });
});
