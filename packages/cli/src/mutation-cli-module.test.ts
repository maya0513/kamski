import { describe, expect, it } from "vite-plus/test";
import { assertClientModule } from "./build/client-module-check.ts";
import { parseModuleProgram } from "./build/parse-module.ts";

async function check(code: string, id = "/app/routes/page.tsx"): Promise<void> {
  return assertClientModule({ code, id });
}

describe("assertClientModule code generation names", () => {
  it("rejects global eval and Function members in every use", async () => {
    await Promise.all(
      [
        "export const run = globalThis.eval;",
        "export const run = new globalThis.Function('return 1');",
        "export const run = window.Function;",
        "export const run = self['Function'];",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("must not generate code at runtime");
      }),
    );
  });

  it("allows eval and Function as declared and type names", async () => {
    await Promise.all(
      [
        "import eval from './helper.ts';",
        "import * as eval from './helper.ts';",
        "export type Runner = eval;",
        "export interface Holder { eval(): void; eval: string; Function: string }",
        "import data from './data.json' with { eval: 'x' }; console.log(data);",
        "enum Holder { eval } console.log(Holder);",
        "export type Holder = { eval(): void; Function: string };",
        "export const isFunction = (value: unknown) => value instanceof eval;",
        "export const run = Function; register(Function); console.log(new Holder(Function));",
      ].map(async (code) => {
        await expect(check(code)).resolves.toBeUndefined();
      }),
    );
  });

  it("rejects eval compared or used as an instanceof operand", async () => {
    await Promise.all(
      [
        "export const same = (value: unknown) => value === eval;",
        "enum Holder { value = eval } console.log(Holder);",
        "export const check = (value: unknown) => eval instanceof Function;",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("(eval in /app/routes/page.tsx)");
      }),
    );
  });
});

describe("assertClientModule environment patterns", () => {
  it("names the environment in destructured reads", async () => {
    await expect(check("const { env } = import.meta; console.log(env);")).rejects.toThrow(
      "(import.meta.env in /app/routes/page.tsx)",
    );
    await expect(check("const { env } = process; console.log(env);")).rejects.toThrow(
      "(process.env in /app/routes/page.tsx)",
    );
    await expect(check("const { env } = process?.x; console.log(env);")).resolves.toBeUndefined();
  });

  it("allows computed non-environment import.meta members", async () => {
    await expect(check("console.log(import.meta['url']);")).resolves.toBeUndefined();
    await expect(check("console.log(import.meta[`url`]);")).resolves.toBeUndefined();
  });

  it("rejects optional destructuring of the environment holders", async () => {
    await expect(check("const { env } = foo?.process; console.log(env);")).rejects.toThrow(
      "(process.env in /app/routes/page.tsx)",
    );
    await expect(check("let env; ({ env } = foo?.process); console.log(env);")).rejects.toThrow(
      "(process.env in /app/routes/page.tsx)",
    );
  });

  it("allows destructuring keys in a for-in statement", async () => {
    await expect(
      check("for (const { env } in process) console.log(env);"),
    ).resolves.toBeUndefined();
    await expect(check("for ({ env } in process) console.log(env);")).resolves.toBeUndefined();
  });

  it("rejects assembled glob patterns in new expressions", async () => {
    await expect(check("export const pages = new import.meta.glob(pattern);")).rejects.toThrow(
      "literal strings",
    );
  });

  it("rejects an empty glob pattern list", async () => {
    await expect(check("export const pages = import.meta.glob([]);")).rejects.toThrow(
      "literal strings",
    );
  });

  it("converts backslashes in the module id", async () => {
    await expect(check("eval('1');", String.raw`\app\routes\page.tsx`)).rejects.toThrow(
      "(eval in /app/routes/page.tsx)",
    );
  });

  it("honors framework paths written with backslashes", async () => {
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: [String.raw`\fw\frontend`],
        id: "/fw/frontend/src/page.ts",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: ["/fw/frontend"],
        id: "C:/fw/frontend/src/page.ts",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: [String.raw`C:\fw\frontend`],
        id: "/fw/frontend/src/page.ts",
      }),
    ).resolves.toBeUndefined();
  });
});

describe("parseModuleProgram dialects", () => {
  it("parses jsx in jsx modules and casts in ts modules", () => {
    expect(parseModuleProgram("const view = <div />;", "x.jsx").type).toBe("Program");
    expect(parseModuleProgram("const value = <string>input;", "x.mts").type).toBe("Program");
    expect(parseModuleProgram("const value = <string>input;", "x.cts").type).toBe("Program");
  });

  it("rejects casts outside ts modules", () => {
    expect(() => parseModuleProgram("const value = <string>input;", "x.js")).toThrow(
      "Unexpected JSX expression",
    );
    expect(() => parseModuleProgram("const value = <string>input;", "x.ts.bak")).toThrow(
      "Unexpected JSX expression",
    );
  });
});
