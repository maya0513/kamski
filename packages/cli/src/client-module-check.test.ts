import { describe, expect, it } from "vite-plus/test";
import { literalString, propertyName } from "./build/ast-node.ts";
import { assertClientModule } from "./build/client-module-check.ts";

async function check(code: string, id = "/app/routes/page.tsx"): Promise<void> {
  return assertClientModule({ code, id });
}

describe("ast node helpers", () => {
  it("reads only literal strings and names private properties", () => {
    expect(literalString({ type: "Identifier", value: "x" })).toBeNull();
    expect(
      propertyName({
        computed: false,
        object: { type: "ThisExpression" },
        property: { name: "secret", type: "PrivateIdentifier" },
        type: "MemberExpression",
      }),
    ).toBe("#private");
  });
});

describe("assertClientModule dynamic imports", () => {
  it("allows literal dynamic imports and literal glob patterns", async () => {
    await expect(
      check(
        'export const load = async () => import("./helper.ts");\n' +
          "export const other = async () => import(`./other.ts`);\n" +
          'export const data = async () => import("./data.json", { with: { type: "json" } });\n' +
          'export const pages = import.meta.glob("./pages/*.tsx");\n' +
          'export const eager = import.meta.globEager(["./a.ts", `./b.ts`]);\n',
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects assembled dynamic import specifiers", async () => {
    await Promise.all(
      [
        "export const load = async (name: string) => import(name);",
        ["export const load = async (name: string) => import(`./", "$", "{name}.ts`);"].join(""),
        'export const load = async (name: string) => import("." + name);',
        "export const load = async () => import(specifier());",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("literal specifier");
      }),
    );
  });

  it("rejects assembled glob patterns", async () => {
    await Promise.all(
      [
        "export const pages = import.meta.glob(pattern);",
        "export const pages = import.meta.glob([pattern]);",
        "export const pages = import.meta.glob();",
        "export const pages = import.meta.glob([,]);",
        "export const pages = import.meta.glob?.(pattern);",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("literal strings");
      }),
    );
  });
});

describe("assertClientModule environment reads", () => {
  it("rejects literal, computed, and destructured environment reads", async () => {
    await Promise.all(
      [
        "console.log(process.env.SECRET);",
        'console.log(process["env"].SECRET);',
        "console.log(process[`env`].SECRET);",
        "console.log(process[key]);",
        "console.log(import.meta.env.SECRET);",
        'console.log(import.meta["env"].SECRET);',
        "console.log(import.meta[key]);",
        "console.log(globalThis.process.env.SECRET);",
        "const { env } = process; console.log(env);",
        "const { env: values } = import.meta; console.log(values);",
        "let env; ({ env } = process); console.log(env);",
        "const { [key]: value } = process; console.log(value);",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("must not read environment values");
      }),
    );
    await expect(check("console.log(import.meta.env.MODE);")).rejects.toThrow(
      "(import.meta.env in /app/routes/page.tsx)",
    );
    await expect(check("console.log(process.env.SECRET);", "/shared/x.ts?import")).rejects.toThrow(
      "(process.env in /shared/x.ts)",
    );
    await expect(check("console.log(globalThis.process.env.SECRET);")).rejects.toThrow(
      "(process.env in /app/routes/page.tsx)",
    );
  });

  it("allows other process and import.meta members", async () => {
    await expect(
      check(
        "console.log(process.cwd(), import.meta.url, globalThis.process.cwd());\n" +
          "const { cwd } = process;\n" +
          "const { 1: one } = process;\n" +
          "const { [key]: value } = other;\n" +
          'const { ["cwd"]: here } = process;\n' +
          "const { ...rest } = process;\n" +
          "console.log(cwd, value, here, rest, other.env);\n" +
          "const { env: otherEnv } = other;\n" +
          "let assigned; ({ env: assigned } = other);\n" +
          "console.log(otherEnv, assigned);\n",
      ),
    ).resolves.toBeUndefined();
  });
});

describe("assertClientModule runtime code generation", () => {
  it("rejects eval and the Function constructor", async () => {
    await Promise.all(
      [
        'eval("1 + 1");',
        "const run = eval; run('1');",
        "const holder = { eval }; console.log(holder);",
        'globalThis.eval("1");',
        'window["eval"]("1");',
        'self.eval("1");',
        'export const run = Function("return 1");',
        'export const run = new Function("return 1");',
        "const eval = 1;",
        'export const run = globalThis.Function("return 1");',
        'export const run = globalThis?.Function("return 1");',
        "export class Holder { [eval]() { return 1; } }",
      ].map(async (code) => {
        await expect(check(code)).rejects.toThrow("must not generate code at runtime");
      }),
    );
  });

  it("allows eval and Function as names that generate nothing", async () => {
    await expect(
      check(
        "export const holder = { eval: 1, run() { return this.eval; } };\n" +
          "export class Holder { eval = 1; run() { return 2; } }\n" +
          "export type Runner = Function;\n" +
          "export const isFunction = (value: unknown) => value instanceof Function;\n" +
          'import { eval as renamed } from "./helper.ts";\n' +
          "export { renamed as eval };\n",
      ),
    ).resolves.toBeUndefined();
  });

  it("reads code as syntax, so strings and comments declare nothing", async () => {
    await expect(
      check(
        'export const text = "import(name) eval process.env Function()";\n' +
          "// import(name) and process.env in a comment\n" +
          "export const pattern = /import\\(name\\)/u;\n" +
          "export const sparse = [,];\n",
      ),
    ).resolves.toBeUndefined();
  });
});

describe("assertClientModule scope", () => {
  it("leaves dependencies, generated modules, framework modules, and data alone", async () => {
    const code = "export const load = async (name: string) => import(name);";
    await expect(check(code, "/app/node_modules/pkg/index.js")).resolves.toBeUndefined();
    await expect(check(code, "/app/.kamski/internal/entry-client.tsx")).resolves.toBeUndefined();
    await expect(check(code, "/app/data.json")).resolves.toBeUndefined();
    await expect(check(code, "/app/style.css")).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code, frameworkPaths: ["/fw/frontend"], id: "/fw/frontend/src/x.ts" }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code, frameworkPaths: ["/fw/frontend"], id: "/fw/frontend" }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code, frameworkPaths: ["/fw/frontend"], id: "/app/x.ts" }),
    ).rejects.toThrow("literal specifier");
  });

  it("fails closed on code the boundary check cannot parse", async () => {
    await expect(check("const = ;")).rejects.toThrow("boundary check cannot parse");
  });

  it("parses decorators and TypeScript syntax in app modules", async () => {
    await expect(
      check(
        "declare const dec: ClassDecorator;\n" +
          "export class Holder { @dec run<T>(value: T): T { return value; } }\n",
      ),
    ).resolves.toBeUndefined();
  });
});
