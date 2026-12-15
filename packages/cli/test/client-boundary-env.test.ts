import { describe, expect, it } from "vite-plus/test";
import {
  assertClientImport,
  assertClientModule,
  clientBoundaryPlugin,
  type ClientBoundaryOptions,
} from "../src/build/client-boundary.ts";

const options: ClientBoundaryOptions = {
  contentFile: "kamski.content.ts",
  endpointsAbsDir: "/app/endpoints",
  root: "/app",
  serverAbsDir: "/app/server",
  serverFile: "/app/kamski.server.ts",
};

function check(source: string, importer = "/app/routes/app.tsx"): void {
  assertClientImport({ importer, options, source });
}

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

  it("rejects environment reads in browser modules", async () => {
    await expect(
      assertClientModule({ code: "console.log(import.meta.env.MODE);", id: "/app/routes/x.tsx" }),
    ).rejects.toThrow("must not read environment values (import.meta.env in /app/routes/x.tsx)");
    await expect(
      assertClientModule({ code: "console.log(process.env.SECRET);", id: "/shared/x.ts?import" }),
    ).rejects.toThrow("process.env in /shared/x.ts");
  });

  it("leaves dependencies, data, and clean modules alone", async () => {
    await expect(
      assertClientModule({
        code: "console.log(process.env.NODE_ENV);",
        id: "/app/node_modules/pkg/index.js",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code: "process.env", id: "/app/data.json" }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code: "process.env", id: "/app/style.css" }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code: "export const value = 1;", id: "/app/routes/x.tsx" }),
    ).resolves.toBeUndefined();
  });
});

describe("clientBoundaryPlugin", () => {
  it("checks every resolution and otherwise defers to the bundler", async () => {
    const plugin = clientBoundaryPlugin(options);
    expect(plugin.name).toBe("kamski-client-boundary");
    const resolveId = plugin.resolveId as (source: string, importer: string | undefined) => unknown;
    expect(resolveId.call(plugin, "preact", "/app/routes/app.tsx")).toBeNull();
    expect(() => resolveId.call(plugin, "node:os", "/app/routes/app.tsx")).toThrow(
      "Node.js builtin",
    );
    const transform = plugin.transform as (code: string, id: string) => Promise<unknown>;
    await expect(
      transform.call(plugin, "export const value = 1;", "/app/routes/app.tsx"),
    ).resolves.toBeNull();
    await expect(
      transform.call(plugin, "console.log(import.meta.env);", "/app/routes/app.tsx"),
    ).rejects.toThrow("must not read environment values");
  });
});
