import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { clientBoundaryOptions } from "./build/client-boundary.ts";
import { boundaryOptions } from "./boundary.test-helpers.ts";

function derived(find: string | RegExp, replacement: string) {
  return clientBoundaryOptions(boundaryOptions, [{ find, replacement }]);
}

function normalized(path: string): string {
  return path
    .split("\\")
    .join("/")
    .replace(/^[A-Za-z]:/u, "");
}

describe("clientBoundaryOptions alias layouts", () => {
  it("derives plain layout roots from bare and rooted replacements", () => {
    expect(derived("@kamski-js/backend", "index.ts").serverOnlyPaths).toEqual(["index.ts"]);
    expect(derived("@kamski-js/backend", "/index.ts").serverOnlyPaths).toEqual(["/index.ts"]);
    expect(derived("@kamski-js/backend", "/fw/backend/index.ts").frameworkPaths).toEqual([]);
    expect(derived("@kamski-js/backend", "/fw/backend/index.ts").serverOnlyPaths).toEqual([
      "/fw/backend",
    ]);
  });

  it("derives src and dist variants from a rooted src layout", () => {
    const result = derived("@kamski-js/backend", "/dist/a/src/b/index.ts");
    expect(result.serverOnlyPaths).toEqual(["/dist/a/src", "/dist/a/dist"]);
    expect(result.frameworkPaths).toEqual([]);
    expect(derived("@kamski-js/backend", "C:/src/index.ts").serverOnlyPaths).toEqual(["/src"]);
    expect(derived("@kamski-js/backend", "/src/C:/index.ts").serverOnlyPaths).toEqual([
      "/src/C:",
      "/dist/C:",
    ]);
    expect(derived("@kamski-js/backend", String.raw`C:\src\index.ts`).serverOnlyPaths).toEqual([
      "/src",
    ]);
  });

  it("derives framework paths only for framework layouts", () => {
    expect(derived("@kamski-js/backend", "/fw/backend/src/index.ts").frameworkPaths).toEqual([
      "/fw/backend",
    ]);
    expect(derived("@kamski-js/backend", "/fw/other/src/index.ts").frameworkPaths).toEqual([]);
    expect(derived("@kamski-js/backend", "/fw/packages/other/index.ts").frameworkPaths).toEqual([
      "/fw/packages/other",
    ]);
    expect(
      derived("@kamski-js/backend", "/fw/node_modules/@kamski-js/other/index.ts").frameworkPaths,
    ).toEqual(["/fw/node_modules/@kamski-js/other"]);
    expect(derived("preact", "/fw/preact/src/index.ts").frameworkPaths).toEqual([]);
    expect(derived("preact", "/fw/preact/src/index.ts").serverOnlyPaths).toEqual([]);
    expect(derived("foo/backend", "/fw/backend/src/index.ts").frameworkPaths).toEqual([]);
    expect(derived("foo/backend", "/fw/backend/src/index.ts").serverOnlyPaths).toEqual([]);
  });

  it("reads windows replacements and replacements with newlines literally", () => {
    const windows = derived("@kamski-js/backend", String.raw`C:\fw\backend\src\index.ts`);
    expect(windows.frameworkPaths).toEqual(["/fw/backend"]);
    expect(windows.serverOnlyPaths).toEqual(["/fw/backend/src", "/fw/backend/dist"]);
    const newline = derived("@kamski-js/backend", "foo\n/fw/backend/src/index.ts");
    expect(newline.frameworkPaths).toEqual([]);
    expect(newline.serverOnlyPaths).toEqual(["foo\n/fw/backend/src"]);
  });
});

describe("clientBoundaryOptions subpath aliases", () => {
  it("derives testing and cloudflare subpath directories", () => {
    expect(
      derived("@kamski-js/frontend/testing", "/fw/frontend/src/testing.ts").serverOnlyPaths,
    ).toEqual([
      "/fw/frontend/src/testing",
      "/fw/frontend/dist/testing",
      "/fw/frontend/src/testing.ts",
      "/fw/frontend/dist/testing.js",
    ]);
    expect(
      derived("@kamski-js/frontend/cloudflare", "/fw/frontend/src/server/cloudflare.ts")
        .serverOnlyPaths,
    ).toEqual(["/fw/frontend/src/server", "/fw/frontend/dist/server"]);
  });

  it("adds no server-only paths for browser subpaths", () => {
    const result = derived("@kamski-js/frontend/client", "/fw/frontend/src/client.ts");
    expect(result.serverOnlyPaths).toEqual([]);
    expect(result.frameworkPaths).toEqual(["/fw/frontend"]);
  });

  it("deduplicates directories from repeated aliases", () => {
    const result = clientBoundaryOptions(boundaryOptions, [
      { find: "@kamski-js/backend", replacement: "/fw/backend/src/index.ts" },
      { find: "@kamski-js/backend", replacement: "/fw/backend/src/index.ts" },
    ]);
    expect(result.serverOnlyPaths).toEqual(["/fw/backend/src", "/fw/backend/dist"]);
    expect(result.frameworkPaths).toEqual(["/fw/backend"]);
  });

  it("reads the specifier out of anchored alias patterns", () => {
    const caret = derived(/@kamski-js\/backend^$/u, "/fw/backend/src/index.ts");
    expect(caret.frameworkPaths).toEqual([]);
    expect(caret.serverOnlyPaths).toEqual([]);
    const dollar = derived(/@kamski-js\/backend$\/x/u, "/fw/backend/src/index.ts");
    expect(dollar.frameworkPaths).toEqual([]);
    expect(dollar.serverOnlyPaths).toEqual([]);
  });

  it("adds the real path behind a symlinked framework root", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-mutation-cli-"));
    await mkdir(join(root, "real", "frontend", "src"), { recursive: true });
    await symlink(join(root, "real"), join(root, "link"), "dir");
    const result = clientBoundaryOptions(boundaryOptions, [
      {
        find: "@kamski-js/frontend/client",
        replacement: join(root, "link", "frontend", "src", "client.ts"),
      },
      {
        find: "@kamski-js/frontend/client",
        replacement: join(root, "real", "frontend", "src", "client.ts"),
      },
    ]);
    expect(result.frameworkPaths).toEqual([
      normalized(join(root, "link", "frontend")),
      normalized(join(root, "real", "frontend")),
    ]);
  });
});

describe("clientBoundaryOptions real paths with backslashes", () => {
  it("converts backslashes in the real framework path", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-mutation-cli-"));
    const real = join(root, String.raw`real\dir`, "frontend");
    await mkdir(join(real, "src"), { recursive: true });
    await symlink(join(root, String.raw`real\dir`), join(root, "link"), "dir");
    const result = derived(
      "@kamski-js/frontend/client",
      join(root, "link", "frontend", "src", "client.ts"),
    );
    expect(result.frameworkPaths).toEqual([
      normalized(join(root, "link", "frontend")),
      normalized(`${root}/real/dir/frontend`),
    ]);
  });
});
