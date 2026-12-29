import { describe, expect, it } from "vite-plus/test";
import { assertClientImport, type ClientBoundaryOptions } from "./build/client-boundary.ts";
import { boundaryOptions, checkBoundaryImport } from "./boundary.test-helpers.ts";

const options = boundaryOptions;
const check = checkBoundaryImport;

function checkWith(
  source: string,
  extra: Partial<ClientBoundaryOptions>,
  importer = "/app/routes/app.tsx",
): void {
  assertClientImport({ importer, options: { ...options, ...extra }, source });
}

describe("client boundary resolved framework paths", () => {
  it("rejects server-only subpaths of every framework package", () => {
    for (const source of [
      "@kamski-js/core/internal",
      "@kamski-js/frontend/internal",
      "@kamski-js/frontend/testing",
      "@kamski-js/frontend/testing/deep",
      "@kamski-js/i18n/internal",
      "@kamski-js/validation/internal",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("server-only entry point");
    }
  });

  it("allows browser framework paths that merely contain server names", () => {
    for (const source of [
      "/app/node_modules/@kamski-js/frontend/dist/index.js",
      "/app/node_modules/@kamski-js/frontend/dist/foo/server/",
      "/app/node_modules/@kamski-js/frontend/dist/xinternal.js",
      "/app/node_modules/@kamski-js/core/dist/server/foo.ts",
      "/app/node_modules/@kamski-js/core/dist/foo/internal/bar.ts",
      "/app/node_modules/@kamski-js/core/dist/foo/internal/",
      "/app/node_modules/@kamski-js/validation/dist/Stryker was here!/x.ts",
      "/app/node_modules/@kamski-js/unknown/dist/Stryker was here!/x.ts",
      "/app/node_modules/@kamski-js/frontend/dist/server/node.js\nfoo",
      "/app/node_modules/@kamski-js/backend/dist/index.js\nfoo",
    ]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
  });

  it("rejects framework paths without a src or dist segment", () => {
    for (const source of [
      "/app/node_modules/@kamski-js/backend/index.js",
      "/app/node_modules/@kamski-js/core/internal.js",
      "node_modules/@kamski-js/backend/dist/index.js",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("server-only entry point");
    }
  });

  it("leaves framework importers alone and checks other importers", () => {
    expect(() => {
      checkWith("node:fs", { frameworkPaths: ["/fw"] }, "/fw/src/page.tsx");
    }).not.toThrow();
    expect(() => {
      checkWith("node:fs", { frameworkPaths: ["/fw"] }, "/app/routes/app.tsx");
    }).toThrow("Node.js builtin");
    expect(() => {
      check("node:fs", "Stryker was here!/page.tsx");
    }).toThrow("Node.js builtin");
  });
});

describe("client boundary specifier near misses", () => {
  it("allows specifiers that only resemble forbidden forms", () => {
    for (const source of [
      "Stryker was here!",
      "./helper.ts.bak?raw",
      "./helper.json.bak?url",
      "fnode:s",
      "xnode:",
      "../lib/sessions.workers.ts.bak",
    ]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
  });

  it("rejects filesystem and directory forms of server paths", () => {
    expect(() => {
      check("/@fs/app/endpoints/halls.ts");
    }).toThrow("endpoint declarations run on the server");
    expect(() => {
      check("../server/");
    }).toThrow("server-only modules");
    expect(() => {
      checkWith("../server/passwords.ts", { serverAbsDir: "/app/server/" });
    }).toThrow("server-only modules");
    expect(() => {
      checkWith("../server/passwords.ts", { serverAbsDir: "/app/server//" });
    }).toThrow("server-only modules");
  });

  it("treats drive-like text away from the start as a bare specifier", () => {
    const extra = { endpointsAbsDir: "/app/routes/xC:/app/endpoints" };
    expect(() => {
      checkWith("xC:/app/endpoints/halls.ts", extra);
    }).not.toThrow();
    expect(() => {
      checkWith("./xC:/app/endpoints/halls.ts", extra);
    }).toThrow("endpoint declarations run on the server");
  });

  it("does not resolve bare specifiers against declared plugin paths", () => {
    expect(() => {
      checkWith("lib/plugin.ts", { pluginPaths: ["lib/plugin.ts"] });
    }).not.toThrow();
  });
});
