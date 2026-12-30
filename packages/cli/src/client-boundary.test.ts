import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { appClientBoundary } from "./build/client-assets.ts";
import {
  assertClientImport,
  clientBoundaryOptions,
  type ClientBoundaryOptions,
} from "./build/client-boundary.ts";
import { boundaryOptions, checkBoundaryImport } from "./boundary.test-helpers.ts";

const options = boundaryOptions,
  check = checkBoundaryImport;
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
    for (const source of [
      "@kamski-js/auth",
      "@kamski-js/backend",
      "@kamski-js/backend/testing",
      "@kamski-js/core/node",
      "@kamski-js/stores",
      "@kamski-js/stores/sqlite",
      "@kamski-js/frontend/node",
      "@kamski-js/frontend/cloudflare",
      "@kamski-js/frontend/internal/build",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("server-only entry point");
    }
  });
  it("allows browser entry points and ordinary packages", () => {
    for (const source of ["@kamski-js/frontend", "@kamski-js/i18n", "@kamski-js/core", "preact"]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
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
    expect(() => {
      check(String.raw`C:\app\endpoints\halls.ts`);
    }).toThrow("endpoint declarations");
    expect(() => {
      check(String.raw`\\app\server\secret.ts`);
    }).toThrow("server-only modules");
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
    expect(() => {
      check("../kamski.markdown.ts");
    }).toThrow("markdown directive declaration file");
  });
  it("rejects the server declaration name even when the app has no server file", () => {
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: { ...options, serverFile: null },
        source: "../kamski.server.ts",
      });
    }).toThrow("server-only modules");
  });
  it("rejects server-only modules by the *.server.ts convention", () => {
    expect(() => {
      check("../lib/sessions.server.ts");
    }).toThrow("server-only modules");
    expect(() => {
      check("../lib/sessions.server");
    }).toThrow("server-only modules");
    expect(() => {
      check("../lib/sessions.server.tsx");
    }).toThrow("server-only modules");
    expect(() => {
      check("some-package/dist/auth.server.js");
    }).toThrow("server-only modules");
    expect(() => {
      check("/app/lib/data.server.ts");
    }).toThrow("server-only modules");
    expect(() => {
      check("../lib/server.ts");
    }).not.toThrow();
    expect(() => {
      check("../lib/styles.server.css");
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

describe("assertClientImport server directory", () => {
  it("appClientBoundary derives the server directory from the config", () => {
    expect(
      appClientBoundary("/app", resolveConfig({ serverDir: "private" }), {
        backend: null,
        endpointsAbsDir: "/app/endpoints",
        endpointsFiles: [],
        serverFile: null,
      }),
    ).toEqual({
      contentFile: "kamski.content.ts",
      endpointsAbsDir: "/app/endpoints",
      markdownFile: "kamski.markdown.ts",
      pluginPaths: [],
      pluginSpecifiers: [],
      root: "/app",
      serverAbsDir: "/app/private",
      serverFile: null,
    });
  });
  it("rejects imports that resolve into the server directory", () => {
    expect(() => {
      check("../server/passwords.ts");
    }).toThrow('server-only modules (the "server/" directory) run on the server');
    expect(() => {
      check("/app/server/nested/sessions.ts");
    }).toThrow("server-only modules");
    expect(() => {
      check("../server");
    }).toThrow("server-only modules");
    expect(() => {
      check("../server/passwords");
    }).toThrow("server-only modules");
    expect(() => {
      check("../server-helpers/passwords.ts");
    }).not.toThrow();
    expect(() => {
      check("../lib/server/passwords.ts");
    }).not.toThrow();
  });

  it("honors a renamed server directory", () => {
    const renamed: ClientBoundaryOptions = { ...options, serverAbsDir: "/app/private" };
    const checkRenamed = (source: string): void => {
      assertClientImport({ importer: "/app/routes/app.tsx", options: renamed, source });
    };
    expect(() => {
      checkRenamed("../private/passwords.ts");
    }).toThrow('server-only modules (the "private/" directory) run on the server');
    expect(() => {
      checkRenamed("../server/passwords.ts");
    }).not.toThrow();
  });
});

describe("assertClientImport generated modules", () => {
  it("allows the generated client, i18n and images modules by their #kamski names", () => {
    for (const source of ["#kamski/client", "#kamski/i18n", "#kamski/images"]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
  });

  it("rejects the generated content module, which embeds every collection entry", () => {
    for (const source of ["#kamski/content", "../.kamski/content.ts", "../.kamski/content"]) {
      expect(() => {
        check(source);
      }).toThrow("embeds every collection entry");
    }
    for (const source of ["@kamski-js/content", "@kamski-js/content/internal"]) {
      expect(() => {
        check(source);
      }).toThrow("server-only entry point");
    }
    expect(() => {
      check("#kamski/content");
    }).toThrow("pass entries to islands through page props");
    expect(() => {
      check("../content.ts", "/app/.kamski/internal/entry-client.tsx");
    }).toThrow("embeds every collection entry");
  });

  it("rejects generated modules that are not browser modules by name and by path", () => {
    for (const source of [
      "#kamski/page-cache",
      "#kamski/internal/server/entry-server",
      "#kamski/unknown",
      "../.kamski/page-cache.ts",
      "../.kamski/internal/server/entry-server.ts",
      "../.kamski",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("is not a browser module");
    }
  });

  it("rejects relative generated imports from app code and names the #kamski replacement", () => {
    for (const [source, name] of [
      ["../.kamski/client.ts", "#kamski/client"],
      ["../.kamski/client", "#kamski/client"],
      ["../.kamski/i18n.ts", "#kamski/i18n"],
      ["/app/.kamski/images.ts", "#kamski/images"],
    ] as const) {
      expect(() => {
        check(source);
      }).toThrow(`use "${name}" instead of a relative path`);
    }
  });

  it("allows the generated loader entry to import the images manifest by path", () => {
    expect(() => {
      check("/app/.kamski/images.ts", "/app/.kamski/internal/entry-client.tsx");
    }).not.toThrow();
    expect(() => {
      check("/app/.kamski/page-cache.ts", "/app/.kamski/internal/entry-client.tsx");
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
    }).toThrow("#kamski/client");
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
    { find: /^@kamski-js\/stores$/u, replacement: "/fw/stores/src/index.ts" },
    { find: /^@kamski-js\/frontend\/internal$/u, replacement: "/fw/frontend/src/internal.ts" },
    {
      find: /^@kamski-js\/content\/internal$/u,
      replacement: "/fw/content/src/internal.ts",
    },
    { find: /^@kamski-js\/core\/node$/u, replacement: "/fw/core/src/node.ts" },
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
      checkDerived("/fw/stores/dist/sqlite.js");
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
      checkDerived("/fw/stores/src/session-store.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/core/src/node");
    }).toThrow("server-only");
  });

  it("rejects the content entries and allows browser framework entries", () => {
    expect(derived.frameworkPaths).toEqual([
      "/fw/frontend",
      "/fw/backend",
      "/fw/stores",
      "/fw/content",
      "/fw/core",
    ]);
    expect(() => {
      checkDerived("/fw/content/src/internal.ts");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/content/dist/internal.js");
    }).toThrow("server-only");
    expect(() => {
      checkDerived("/fw/content/src/declare.ts");
    }).toThrow("server-only");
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
    expect(empty.allowedPaths).toBeUndefined();
  });

  it("rejects deep imports into the framework packages under node_modules", () => {
    for (const source of [
      "/app/node_modules/@kamski-js/backend/dist/index.js",
      "/app/node_modules/@kamski-js/stores/dist/sqlite.js",
      "/app/node_modules/@kamski-js/core/dist/node.js",
      "/app/node_modules/@kamski-js/stores/src/index.ts",
      "/app/node_modules/@kamski-js/frontend/dist/internal/build.js",
      "/app/node_modules/@kamski-js/frontend/dist/internal.js",
      "/app/node_modules/@kamski-js/content/dist/internal.js",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("server-only");
    }
    expect(() => {
      check("/app/node_modules/@kamski-js/validation/dist/index.js");
    }).not.toThrow();
  });
});
