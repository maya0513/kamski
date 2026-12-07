import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import type { DevContext } from "../src/dev/dev.ts";
import { isIslandOnlyChange, snapshotSources } from "../src/dev/dev-watch.ts";

describe("snapshotSources", () => {
  it("includes the server file when it exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-watch-"));
    await mkdir(join(root, "routes"), { recursive: true });
    await writeFile(join(root, "routes", "index.tsx"), "export default 1;");
    await writeFile(join(root, "kamski.server.ts"), "export const hooks = {};");
    const ctx = { config: resolveConfig(), root } as unknown as DevContext;
    const snapshot = await snapshotSources(ctx);
    expect(snapshot.has(join(root, "kamski.server.ts"))).toBe(true);
    expect(snapshot.has(join(root, "routes", "index.tsx"))).toBe(true);
  });
});

describe("isIslandOnlyChange size changes", () => {
  it("is not an island-only change when a file was added", () => {
    const before = new Map([
      ["/app/islands/a.ts", "1"],
      ["/app/routes/index.tsx", "1"],
    ]);
    const after = new Map([
      ["/app/islands/a.ts", "2"],
      ["/app/islands/b.ts", "1"],
      ["/app/routes/index.tsx", "1"],
    ]);
    expect(isIslandOnlyChange(before, after, "/app/islands/")).toBe(false);
  });
});
