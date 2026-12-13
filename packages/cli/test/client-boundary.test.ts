import { describe, expect, it } from "vite-plus/test";
import {
  assertClientImport,
  assertClientModule,
  clientBoundaryOptions,
  clientBoundaryPlugin,
  type ClientBoundaryOptions,
} from "../src/build/client-boundary.ts";

const options: ClientBoundaryOptions = {
  contentFile: "kamski.content.ts",
  endpointsAbsDir: "/app/endpoints",
  root: "/app",
  serverFile: "/app/kamski.server.ts",
};

function check(source: string, importer = "/app/routes/app.tsx"): void {
  assertClientImport({ importer, options, source });
}

describe("assertClientImport", () => {
  it("rejects Node.js builtins with and without the node: prefix", () => {
    expect(() => {
      check("node:fs");
    }).toThrow("Node.js builtin");
    expect(() => {
      check("fs/promises");
    }).toThrow("Node.js builtin");
    expect(() => {
      check("path");
    }).toThrow("must not import");
  });

  it("assertClientImport rejects server-only framework entry points", () => {
    expect(() => {
      check("@kamski-js/backend");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/backend/testing");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/core/node");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/core/sqlite");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/frontend/node");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/frontend/cloudflare");
    }).toThrow("server-only entry point");
    expect(() => {
      check("@kamski-js/frontend/internal/build");
    }).toThrow("server-only entry point");
  });

  it("allows browser entry points and ordinary packages", () => {
    expect(() => {
      check("@kamski-js/frontend");
    }).not.toThrow();
    expect(() => {
      check("@kamski-js/frontend/i18n");
    }).not.toThrow();
    expect(() => {
      check("@kamski-js/core");
    }).not.toThrow();
    expect(() => {
      check("preact");
    }).not.toThrow();
    expect(() => {
      check("./helper.ts");
    }).not.toThrow();
  });

  it("rejects imports that resolve into the endpoints directory", () => {
    expect(() => {
      check("../endpoints/halls.ts");
    }).toThrow("endpoint declarations run on the server");
    expect(() => {
      check("/app/endpoints/halls.ts");
    }).toThrow("endpoint declarations");
    expect(() => {
      check("../endpoints");
    }).toThrow("endpoint declarations");
  });

  it("rejects the server and content declaration files with or without extension", () => {
    expect(() => {
      check("../kamski.server.ts");
    }).toThrow("server declaration file");
    expect(() => {
      check("../kamski.server");
    }).toThrow("server declaration file");
    expect(() => {
      check("../kamski.content.ts");
    }).toThrow("content declaration file");
    expect(() => {
      check("../kamski.content");
    }).toThrow("content declaration file");
  });

  it("allows the server file check to pass when the app has no server file", () => {
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: { ...options, serverFile: null },
        source: "../kamski.server.ts",
      });
    }).not.toThrow();
  });

  it("rejects Workers variant modules", () => {
    expect(() => {
      check("../sessions.workers.ts");
    }).toThrow("Workers variant");
    expect(() => {
      check("../sessions.workers.js");
    }).toThrow("Workers variant");
  });
});

describe("assertClientImport generated modules", () => {
  it("allows the generated client, content, i18n and images modules and rejects other generated modules", () => {
    expect(() => {
      check("../.kamski/client.ts");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/client");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/i18n.ts");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/i18n");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/content.ts");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/content");
    }).not.toThrow();
    expect(() => {
      check("@kamski-js/frontend/internal/content");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/images.ts");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/images");
    }).not.toThrow();
    expect(() => {
      check("../.kamski/internal/server/entry-server.ts");
    }).toThrow("is not a browser module");
  });

  it("rejects framework server entry paths reached by relative import", () => {
    expect(() => {
      check("../../node_modules/@kamski-js/frontend/dist/server/node.js", "/app/routes/app.tsx");
    }).toThrow("framework server entry");
  });

  it("names the importer and the generated client in the error", () => {
    expect(() => {
      check("node:fs");
    }).toThrow("(imported from /app/routes/app.tsx)");
    expect(() => {
      check("node:fs");
    }).toThrow(".kamski/client.ts");
    expect(() => {
      assertClientImport({ importer: undefined, options, source: "node:fs" });
    }).not.toThrow();
  });

  it("leaves framework entry points without an importer to the bundler", () => {
    expect(() => {
      assertClientImport({ importer: undefined, options, source: "./anything.ts" });
    }).not.toThrow();
  });
});

describe("resolved server-only paths", () => {
  const alias = [
    { find: "@kamski-js/frontend/client", replacement: "/fw/frontend/src/client/client.ts" },
    { find: /^@kamski-js\/backend$/u, replacement: "/fw/backend/src/index.ts" },
    { find: /^@kamski-js\/frontend\/node$/u, replacement: "/fw/frontend/src/server/node.ts" },
    {
      find: /^@kamski-js\/frontend\/sqlite$/u,
      replacement: "/fw/frontend/src/sqlite/store.ts",
    },
    { find: /^@kamski-js\/frontend\/internal$/u, replacement: "/fw/frontend/src/internal.ts" },
    {
      find: /^@kamski-js\/frontend\/internal\/content$/u,
      replacement: "/fw/frontend/src/internal/content.ts",
    },
    { find: /^@kamski-js\/core\/node$/u, replacement: "/fw/core/src/node.ts" },
    { find: /^@kamski-js\/core\/sqlite$/u, replacement: "/fw/core/src/sqlite.ts" },
  ];
  const derived = clientBoundaryOptions(options, alias);

  function checkDerived(source: string): void {
    assertClientImport({ importer: "/app/routes/app.tsx", options: derived, source });
  }

  it("rejects alias-resolved backend and server entry paths in both layouts", () => {
    expect(() => {
      checkDerived("/fw/backend/src/index.ts");
    }).toThrow("resolved path is a server-only entry point");
    expect(() => {
      checkDerived("/fw/backend/dist/env.js");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("../../fw/backend/src/env.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/frontend/src/server/cloudflare.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/frontend/dist/server/node.js");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/frontend/dist/sqlite/store.js");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/frontend/src/internal/build.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/frontend/src/internal.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/core/src/node.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/core/dist/sqlite.js");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/core/src/node");
    }).toThrow("server-only");
  });

  it("allows the internal content entry and browser framework entries", () => {
    expect(() => {
      checkDerived("/fw/frontend/src/internal/content.ts");
    }).not.toThrow();
    expect(() => {
      checkDerived("/fw/frontend/dist/internal/content.js");
    }).not.toThrow();
    expect(() => {
      checkDerived("/fw/core/src/index.ts");
    }).not.toThrow();
    expect(() => {
      checkDerived("/fw/frontend/src/index.ts");
    }).not.toThrow();
  });

  it("clientBoundaryOptions derives the same paths from a dist layout and from string alias entries", () => {
    const dist = clientBoundaryOptions(options, [
      { find: "@kamski-js/backend", replacement: "/opt/backend/dist/index.js" },
    ]);
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: dist,
        source: "/opt/backend/src/env.ts",
      });
    }).toThrow("server-only");
    const plain = clientBoundaryOptions(options, [
      { find: "@kamski-js/backend", replacement: "/opt/backend/index.js" },
    ]);
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: plain,
        source: "/opt/backend/env.js",
      });
    }).toThrow("server-only");
    const empty = clientBoundaryOptions(options, []);
    expect(empty.serverOnlyPaths).toEqual([]);
    expect(empty.allowedPaths).toEqual([]);
  });

  it("rejects deep imports into the framework packages under node_modules", () => {
    expect(() => {
      check("/app/node_modules/@kamski-js/backend/dist/index.js");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/frontend/dist/sqlite/store.js");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/core/dist/node.js");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/core/src/sqlite.ts");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/frontend/dist/internal/build.js");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/frontend/dist/internal.js");
    }).toThrow("server-only");
    expect(() => {
      check("/app/node_modules/@kamski-js/frontend/dist/internal/content.js");
    }).not.toThrow();
  });
});

describe("environment and embedding imports", () => {
  it("rejects environment files in every import form", () => {
    expect(() => {
      check("../.env");
    }).toThrow("environment files stay on the server");
    expect(() => {
      check("../.env.local?raw");
    }).toThrow("environment files");
    expect(() => {
      check("../.dev.vars");
    }).toThrow("environment files");
    expect(() => {
      check("../.dev.vars.local?url");
    }).toThrow("environment files");
  });

  it("rejects raw, url, and inline imports of code files", () => {
    expect(() => {
      check("./helper.ts?raw");
    }).toThrow("embed the file contents");
    expect(() => {
      check("./data.json?inline");
    }).toThrow("embed the file contents");
    expect(() => {
      check("./helper.ts?url");
    }).toThrow("embed the file contents");
    expect(() => {
      check("./helper.ts?import&raw");
    }).toThrow("embed the file contents");
  });

  it("allows raw text content and ordinary module imports", () => {
    expect(() => {
      check("./guide.md?raw");
    }).not.toThrow();
    expect(() => {
      check("./note.txt?url");
    }).not.toThrow();
    expect(() => {
      check("./helper.ts?import");
    }).not.toThrow();
    expect(() => {
      check("./helper.ts");
    }).not.toThrow();
  });

  it("rejects environment reads in browser modules", () => {
    expect(() => {
      assertClientModule({ code: "console.log(import.meta.env.MODE);", id: "/app/routes/x.tsx" });
    }).toThrow("must not read environment values (import.meta.env in /app/routes/x.tsx)");
    expect(() => {
      assertClientModule({ code: "console.log(process.env.SECRET);", id: "/shared/x.ts?import" });
    }).toThrow("process.env in /shared/x.ts");
  });

  it("leaves dependencies, data, and clean modules alone", () => {
    expect(() => {
      assertClientModule({
        code: "console.log(process.env.NODE_ENV);",
        id: "/app/node_modules/pkg/index.js",
      });
    }).not.toThrow();
    expect(() => {
      assertClientModule({ code: "process.env", id: "/app/data.json" });
    }).not.toThrow();
    expect(() => {
      assertClientModule({ code: "process.env", id: "/app/style.css" });
    }).not.toThrow();
    expect(() => {
      assertClientModule({ code: "export const value = 1;", id: "/app/routes/x.tsx" });
    }).not.toThrow();
  });
});

describe("clientBoundaryPlugin", () => {
  it("checks every resolution and otherwise defers to the bundler", () => {
    const plugin = clientBoundaryPlugin(options);
    expect(plugin.name).toBe("kamski-client-boundary");
    const resolveId = plugin.resolveId as (source: string, importer: string | undefined) => unknown;
    expect(resolveId.call(plugin, "preact", "/app/routes/app.tsx")).toBeNull();
    expect(() => resolveId.call(plugin, "node:os", "/app/routes/app.tsx")).toThrow(
      "Node.js builtin",
    );
    const transform = plugin.transform as (code: string, id: string) => unknown;
    expect(transform.call(plugin, "export const value = 1;", "/app/routes/app.tsx")).toBeNull();
    expect(() =>
      transform.call(plugin, "console.log(import.meta.env);", "/app/routes/app.tsx"),
    ).toThrow("must not read environment values");
  });
});
