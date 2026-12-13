import { describe, expect, it } from "vite-plus/test";
import {
  assertClientImport,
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

  it("rejects server-only framework entry points", () => {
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
  it("allows the generated client, content and i18n modules and rejects other generated modules", () => {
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

describe("clientBoundaryPlugin", () => {
  it("checks every resolution and otherwise defers to the bundler", () => {
    const plugin = clientBoundaryPlugin(options);
    expect(plugin.name).toBe("kamski-client-boundary");
    const resolveId = plugin.resolveId as (source: string, importer: string | undefined) => unknown;
    expect(resolveId.call(plugin, "preact", "/app/routes/app.tsx")).toBeNull();
    expect(() => resolveId.call(plugin, "node:os", "/app/routes/app.tsx")).toThrow(
      "Node.js builtin",
    );
  });
});
