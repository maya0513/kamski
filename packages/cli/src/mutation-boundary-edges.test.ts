import { describe, expect, it } from "vite-plus/test";
import {
  assertClientImport,
  clientBoundaryOptions,
  type ClientBoundaryOptions,
} from "./build/client-boundary.ts";
import { isNode } from "./build/ast-node.ts";
import { assertClientModule } from "./build/client-module-check.ts";
import { boundaryOptions, checkBoundaryImport } from "./boundary.test-helpers.ts";

const options = boundaryOptions;
const check = checkBoundaryImport;

function checkWith(source: string, extra: Partial<ClientBoundaryOptions>): void {
  assertClientImport({
    importer: "/app/routes/app.tsx",
    options: { ...options, ...extra },
    source,
  });
}

async function checkModule(code: string, id = "/app/routes/page.tsx"): Promise<void> {
  return assertClientModule({ code, id });
}

describe("client boundary declaration files and declared modules", () => {
  it("rejects a bare Node.js builtin without a query", () => {
    expect(() => {
      check("path");
    }).toThrow("Node.js builtin");
    expect(() => {
      check("fs");
    }).toThrow("Node.js builtin");
    for (const builtin of ["sqlite", "test"]) {
      expect(() => {
        check(builtin);
      }).toThrow("Node.js builtin");
    }
    expect(() => {
      check("#kamski/env");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/env.ts");
    }).toThrow('use "#kamski/env" instead of a relative path');
  });

  it("rejects the config declaration file by exact reason", () => {
    expect(() => {
      check("../kamski.config.ts");
    }).toThrow("the config declaration file runs at build time");
    expect(() => {
      check("../kamski.config");
    }).toThrow("the config declaration file runs at build time");
    expect(() => {
      check("../kamski.content.ts");
    }).toThrow("the content declaration file runs at build time");
  });

  it("rejects declared plugin modules by path and by specifier", () => {
    expect(() => {
      checkWith("../lib/plugin.ts", { pluginPaths: ["/app/lib/plugin.ts"] });
    }).toThrow("the declared plugin module runs at build time or on the server");
    expect(() => {
      checkWith("my-plugin", { pluginSpecifiers: ["my-plugin"] });
    }).toThrow('plugin module "my-plugin" is declared for the build or the server');
    expect(() => {
      checkWith("../lib/plugin.ts", { pluginPaths: ["/app/lib/other.ts"] });
    }).not.toThrow();
  });

  it("allows declared allowed paths inside server-only trees", () => {
    const extra = {
      allowedPaths: ["/app/private/allowed.ts"],
      serverOnlyPaths: ["/app/private"],
    };
    expect(() => {
      checkWith("../private/allowed.ts", extra);
    }).not.toThrow();
    expect(() => {
      checkWith("../private/secret.ts", extra);
    }).toThrow("the resolved path is a server-only entry point");
  });

  it("rejects server-only paths and their children only", () => {
    const extra = { serverOnlyPaths: ["/app/private"] };
    expect(() => {
      checkWith("../private/secret.ts", extra);
    }).toThrow("the resolved path is a server-only entry point");
    expect(() => {
      checkWith("../private", extra);
    }).toThrow("the resolved path is a server-only entry point");
    expect(() => {
      checkWith("../lib/helper.ts", extra);
    }).not.toThrow();
    expect(() => {
      checkWith("../privateer/secret.ts", extra);
    }).not.toThrow();
  });

  it("rejects the generated directory itself and relative generated imports", () => {
    expect(() => {
      check("../.kamski");
    }).toThrow('generated module ".kamski/" is not a browser module');
    expect(() => {
      check("../.kamski/client.ts");
    }).toThrow('use "#kamski/client" instead of a relative path');
    expect(() => {
      check("../.kamski/secret.ts");
    }).toThrow('generated module ".kamski/secret.ts" is not a browser module');
  });

  it("allows generated modules to import each other by relative path", () => {
    expect(() => {
      assertClientImport({
        importer: "/app/.kamski/internal/entry.ts",
        options,
        source: "../client.ts",
      });
    }).not.toThrow();
    expect(() => {
      assertClientImport({ importer: "/app/.kamski", options, source: "./client.ts" });
    }).not.toThrow();
    expect(() => {
      assertClientImport({
        importer: "/app/.kamski/internal/entry.ts",
        options,
        source: "../secret.ts",
      });
    }).toThrow('generated module ".kamski/secret.ts" is not a browser module');
  });
});

describe("client boundary specifier shapes", () => {
  it("rejects internal entry points with and without a deep path", () => {
    for (const source of [
      "@kamski-js/i18n/internal",
      "@kamski-js/i18n/internal/deep/path",
      "@kamski-js/validation/internal",
      "@kamski-js/validation/internal/deep/path",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("server-only entry point");
    }
    for (const source of [
      "@kamski-js/i18n/internalx",
      "@kamski-js/i18n/x/internal",
      "@kamski-js/@kamski-js/i18n/internal",
      "@kamski-js/validation",
    ]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
  });

  it("rejects environment files and embedding imports of code only", () => {
    for (const source of ["../.env", "../.env.local", "../.dev.vars", "../.dev.vars.local"]) {
      expect(() => {
        check(source);
      }).toThrow("environment files stay on the server");
    }
    expect(() => {
      check("../lib/.envrc");
    }).not.toThrow();
    for (const source of ["./helper.ts?raw", "./helper.ts?url", "./helper.ts?inline"]) {
      expect(() => {
        check(source);
      }).toThrow("embed the file contents in the browser bundle");
    }
    expect(() => {
      check("./notes.md?raw");
    }).not.toThrow();
    expect(() => {
      check("./helper.ts?import");
    }).not.toThrow();
  });

  it("derives src and dist variants and the framework root from aliases", () => {
    const derived = clientBoundaryOptions(options, [
      { find: "@kamski-js/auth", replacement: "/fw/packages/auth/dist/index.ts" },
    ]);
    expect(derived.serverOnlyPaths).toContain("/fw/packages/auth/dist");
    expect(derived.serverOnlyPaths).toContain("/fw/packages/auth/src");
    expect(derived.frameworkPaths).toEqual(["/fw/packages/auth"]);
    const windows = clientBoundaryOptions(options, [
      { find: "@kamski-js/backend", replacement: String.raw`C:\fw\packages\backend\index.js` },
    ]);
    expect(windows.frameworkPaths).toContain("/fw/packages/backend");
  });
});

describe("client module environment shapes", () => {
  it("rejects optional-member and nested process environment reads", async () => {
    await Promise.all(
      [
        "console.log(process?.env.SECRET);",
        "console.log(foo.process.env.SECRET);",
        "console.log(foo?.process?.env.SECRET);",
      ].map(async (code) => {
        await expect(checkModule(code)).rejects.toThrow("must not read environment values");
      }),
    );
    await expect(checkModule("console.log(process.env.SECRET);")).rejects.toThrow(
      "(process.env in /app/routes/page.tsx)",
    );
    await expect(checkModule("console.log(foo?.env.SECRET);")).resolves.toBeUndefined();
    await expect(checkModule("console.log(foo.process.cwd());")).resolves.toBeUndefined();
    await expect(checkModule("console.log(foo.meta.env.SECRET);")).resolves.toBeUndefined();
  });

  it("rejects destructured environment reads in every pattern shape", async () => {
    await Promise.all(
      [
        "const { env } = process; console.log(env);",
        "const { other, env } = process; console.log(other, env);",
        "const { ['env']: values } = process; console.log(values);",
        "const { [key]: values } = process; console.log(values);",
        "let values; ({ env: values } = import.meta); console.log(values);",
      ].map(async (code) => {
        await expect(checkModule(code)).rejects.toThrow("must not read environment values");
      }),
    );
    await Promise.all(
      [
        "const { other } = process; console.log(other);",
        "const { ['other']: values } = process; console.log(values);",
        "const env = process; console.log(env);",
      ].map(async (code) => {
        await expect(checkModule(code)).resolves.toBeUndefined();
      }),
    );
  });
});

describe("client module runtime code shapes", () => {
  it("separates eval names from eval references", async () => {
    await Promise.all(
      [
        "const holder = { eval }; console.log(holder);",
        "const holder = { [eval]: 1 }; console.log(holder);",
        "console.log(holder[eval]);",
        "globalThis?.eval('1');",
        "console.log(eval.x);",
        "export class Holder { eval = eval; }",
      ].map(async (code) => {
        await expect(checkModule(code)).rejects.toThrow("(eval in /app/routes/page.tsx)");
      }),
    );
    await Promise.all(
      [
        "const holder = { eval: 1, eval() { return 1; } }; console.log(holder.eval);",
        "export class Holder { eval() { return 1; } }",
        "console.log(holder?.eval);",
      ].map(async (code) => {
        await expect(checkModule(code)).resolves.toBeUndefined();
      }),
    );
  });

  it("separates Function and glob names from the forbidden calls", async () => {
    await expect(
      checkModule("export const run = globalThis?.Function('return 1');"),
    ).rejects.toThrow("(Function in /app/routes/page.tsx)");
    await expect(
      checkModule("export const pages = import.meta.globEager(pattern);"),
    ).rejects.toThrow("literal strings");
    await expect(
      checkModule("export const pages = import.meta.globEager?.(pattern);"),
    ).rejects.toThrow("literal strings");
    await expect(checkModule("@sealed export class Holder {}")).resolves.toBeUndefined();
    await expect(
      checkModule("export const pages = import.meta.glob(['./a.ts', pattern]);"),
    ).rejects.toThrow("literal strings");
    await Promise.all(
      [
        "foo.Function('return 1');",
        "foo.bar('return 1');",
        "export const pages = import.meta.other(pattern);",
        "export const pages = foo.glob(pattern);",
      ].map(async (code) => {
        await expect(checkModule(code)).resolves.toBeUndefined();
      }),
    );
  });

  it("parses jsx and reports parse failures with their cause", async () => {
    await expect(checkModule("export const view = <div>{eval('1')}</div>;")).rejects.toThrow(
      "(eval in /app/routes/page.tsx)",
    );
    await expect(checkModule("export const = ;")).rejects.toMatchObject({
      cause: expect.any(Error),
    });
  });

  it("strips the query from the module id and honors framework paths", async () => {
    await expect(checkModule("eval('1');", "/app/routes/page.tsx?import")).rejects.toThrow(
      "(eval in /app/routes/page.tsx)",
    );
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: ["/fw"],
        id: "/fw/src/page.ts",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: ["/fw"],
        id: "/fw2/page.ts",
      }),
    ).rejects.toThrow("(eval in /fw2/page.ts)");
    await expect(
      assertClientModule({
        code: "eval('1');",
        frameworkPaths: ["/fw/page.ts"],
        id: "/fw/page.ts",
      }),
    ).resolves.toBeUndefined();
    await expect(checkModule("eval('1');", "Stryker was here!/page.ts")).rejects.toThrow(
      "(eval in Stryker was here!/page.ts)",
    );
  });
});

describe("ast node shape", () => {
  it("requires a string type field", () => {
    expect(isNode({ type: "Identifier" })).toBe(true);
    expect(isNode({ type: 1 })).toBe(false);
    expect(isNode({})).toBe(false);
    expect(isNode(null)).toBe(false);
    expect(isNode("Identifier")).toBe(false);
  });
});

describe("content alias boundary", () => {
  it("derives server-only paths from the content entry alias", () => {
    const derived = clientBoundaryOptions(boundaryOptions, [
      { find: "@kamski-js/content", replacement: "/fw/content/src/index.ts" },
    ]);
    expect(derived.serverOnlyPaths).toContain("/fw/content/src");
    expect(derived.serverOnlyPaths).toContain("/fw/content/dist");
    const windows = clientBoundaryOptions(boundaryOptions, [
      { find: "@kamski-js/content", replacement: "C:/fw/content/src/index.ts" },
    ]);
    expect(windows.serverOnlyPaths).toContain("/fw/content/src");
    expect(windows.serverOnlyPaths).toContain("/fw/content/dist");
    const nested = clientBoundaryOptions(boundaryOptions, [
      { find: "@kamski-js/content", replacement: "/fw/C:/content/src/index.ts" },
    ]);
    expect(nested.serverOnlyPaths).toContain("/fw/C:/content/src");
    expect(nested.serverOnlyPaths).toContain("/fw/C:/content/dist");
    expect(nested.serverOnlyPaths).not.toContain("/fw//content/src");
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: derived,
        source: "/fw/content/dist/declare.js",
      });
    }).toThrow("server-only");
  });
});

describe("environment member access", () => {
  it("allows a computed non-env member of process", async () => {
    await expect(
      assertClientModule({
        code: 'export const argv = process["argv"];',
        id: "/app/routes/page.tsx",
      }),
    ).resolves.toBeUndefined();
  });

  it("rejects a computed dynamic member of process", async () => {
    await expect(
      assertClientModule({
        code: "export const value = process[key];",
        id: "/app/routes/page.tsx",
      }),
    ).rejects.toThrow("must not read environment values");
  });

  it("allows a private name member of process", async () => {
    await expect(
      assertClientModule({
        code: "export class Holder { #env = 1; read() { return process.#env; } }",
        id: "/app/routes/page.tsx",
      }),
    ).resolves.toBeUndefined();
  });
});
