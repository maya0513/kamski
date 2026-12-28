import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  assertGeneratedImportName,
  assertGeneratedImportsDeclared,
  generatedImportsPlugin,
} from "./build/generated-imports.ts";

async function withPackageJson(body: string | null, run: (root: string) => void): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "kamski-generated-imports-"));
  try {
    if (body !== null) {
      await writeFile(join(root, "package.json"), body);
    }
    run(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

describe("assertGeneratedImportsDeclared", () => {
  it("accepts the declared generated module imports", async () => {
    await withPackageJson(
      JSON.stringify({ imports: { "#kamski/*": "./.kamski/*.ts" }, type: "module" }),
      (root) => {
        expect(() => {
          assertGeneratedImportsDeclared(root);
        }).not.toThrow();
      },
    );
  });

  it("rejects a missing package.json and names the declaration", async () => {
    await withPackageJson(null, (root) => {
      expect(() => {
        assertGeneratedImportsDeclared(root);
      }).toThrow("package.json is missing");
      expect(() => {
        assertGeneratedImportsDeclared(root);
      }).toThrow('"#kamski/*": "./.kamski/*.ts"');
    });
  });

  it("rejects invalid JSON", async () => {
    await withPackageJson("{ nope", (root) => {
      expect(() => {
        assertGeneratedImportsDeclared(root);
      }).toThrow("is not valid JSON");
    });
  });

  it("rejects a missing or different declaration", async () => {
    await Promise.all(
      [
        JSON.stringify({ type: "module" }),
        JSON.stringify({ imports: { "#kamski/*": "./generated/*.ts" } }),
        JSON.stringify({ imports: "#kamski/*" }),
        JSON.stringify(["not", "an", "object"]),
      ].map(async (body) => {
        await withPackageJson(body, (root) => {
          expect(() => {
            assertGeneratedImportsDeclared(root);
          }).toThrow("package.json must declare");
        });
      }),
    );
  });
});

describe("assertGeneratedImportName", () => {
  const root = "/app";

  function check(source: string, importer: string | undefined = "/app/endpoints/health.ts"): void {
    assertGeneratedImportName({ importer, root, source });
  }

  it("allows every generated module by its #kamski name", () => {
    for (const name of ["client", "content", "i18n", "images", "page-cache"]) {
      expect(() => {
        check(`#kamski/${name}`);
      }).not.toThrow();
    }
    expect(() => {
      check("#kamski/client?import");
    }).not.toThrow();
  });

  it("rejects unknown #kamski names and lists the generated modules", () => {
    expect(() => {
      check("#kamski/routes");
    }).toThrow("is not a generated module");
    expect(() => {
      check("#kamski/client.ts");
    }).toThrow("#kamski/page-cache");
  });

  it("rejects relative and absolute generated imports from app code with the replacement name", () => {
    expect(() => {
      check("../.kamski/page-cache.ts");
    }).toThrow('use "#kamski/page-cache" instead of "../.kamski/page-cache.ts"');
    expect(() => {
      check("/app/.kamski/content.ts", "/app/routes/index.tsx");
    }).toThrow('use "#kamski/content"');
    expect(() => {
      check("/@fs/app/.kamski/i18n.ts", "/app/routes/index.tsx");
    }).toThrow('use "#kamski/i18n"');
    expect(() => {
      check("../.kamski/images", "/app/routes/index.tsx");
    }).toThrow('use "#kamski/images"');
    expect(() => {
      check(String.raw`C:\app\.kamski\client.ts`, "/app/routes/index.tsx");
    }).toThrow('use "#kamski/client"');
    expect(() => {
      check(String.raw`\\app\.kamski\i18n.ts`, "/app/routes/index.tsx");
    }).toThrow('use "#kamski/i18n"');
  });

  it("rejects framework-owned generated modules from app code", () => {
    expect(() => {
      check("../.kamski/internal/server/entry-server.ts");
    }).toThrow("framework-owned");
    expect(() => {
      check("../.kamski/types.d.ts");
    }).toThrow("framework-owned");
  });

  it("allows ordinary imports and generated entries importing by path", () => {
    expect(() => {
      check("./helper.ts");
    }).not.toThrow();
    expect(() => {
      check("../lib/data.ts");
    }).not.toThrow();
    expect(() => {
      check("preact");
    }).not.toThrow();
    expect(() => {
      check("/app/.kamski/page-cache.ts", "/app/.kamski/internal/entry-server.ts");
    }).not.toThrow();
    expect(() => {
      assertGeneratedImportName({ importer: undefined, root, source: "../.kamski/client.ts" });
    }).not.toThrow();
  });

  it("leaves absolute generated paths to the build when the dev server asks", () => {
    expect(() => {
      assertGeneratedImportName({
        checkAbsolutePaths: false,
        importer: "/app/routes/index.tsx",
        root,
        source: "/@fs/app/.kamski/internal/entry-client.tsx",
      });
    }).not.toThrow();
    expect(() => {
      assertGeneratedImportName({
        checkAbsolutePaths: false,
        importer: "/app/routes/index.tsx",
        root,
        source: "../.kamski/client.ts",
      });
    }).toThrow('use "#kamski/client"');
    const plugin = generatedImportsPlugin(root, false),
      resolveId = plugin.resolveId as (source: string, importer: string | undefined) => null;
    expect(resolveId("/app/.kamski/images.ts", "/app/routes/index.tsx")).toBeNull();
  });

  it("exposes the check as a Vite plugin", () => {
    const plugin = generatedImportsPlugin(root),
      resolveId = plugin.resolveId as (source: string, importer: string | undefined) => null;
    expect(plugin.name).toBe("kamski-generated-imports");
    expect(resolveId("#kamski/client", "/app/lib/api.ts")).toBeNull();
    expect(() => {
      resolveId("../.kamski/client.ts", "/app/lib/api.ts");
    }).toThrow('use "#kamski/client"');
  });
});
