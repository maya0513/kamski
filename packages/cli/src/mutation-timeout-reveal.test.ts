import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { clientBoundaryOptions } from "./build/client-boundary.ts";
import { boundaryOptions } from "./boundary.test-helpers.ts";

function normalized(path: string): string {
  return path.split("\\").join("/");
}

describe.skipIf(process.platform === "win32")("clientBoundaryOptions drive extraction", () => {
  it("does not read a drive letter out of a later path segment", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-mutation-cli-"));
    await mkdir(join(root, "real", "frontend", "src"), { recursive: true });
    await mkdir(join(root, "a:b"), { recursive: true });
    await symlink(join(root, "real"), join(root, "a:b", "link"), "dir");
    const result = clientBoundaryOptions(boundaryOptions, [
      {
        find: "@kamski-js/frontend/client",
        replacement: join(root, "a:b", "link", "frontend", "src", "client.ts"),
      },
    ]);
    expect(result.frameworkPaths).toEqual([
      normalized(join(root, "a:b", "link", "frontend")),
      normalized(join(root, "real", "frontend")),
    ]);
  });

  it("does not treat a digit and colon prefix as a drive", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-mutation-cli-"));
    await mkdir(join(root, "real", "frontend", "src"), { recursive: true });
    await symlink(join(root, "real", "frontend"), join(root, "1:frontend"), "dir");
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const result = clientBoundaryOptions(boundaryOptions, [
        { find: "@kamski-js/1:frontend", replacement: "1:frontend/src/client.ts" },
      ]);
      expect(result.frameworkPaths).toEqual([
        "1:frontend",
        normalized(join(root, "real", "frontend")),
      ]);
    } finally {
      process.chdir(cwd);
    }
  });
});
