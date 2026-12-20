import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import type { DevContext } from "./dev/dev.ts";
import { snapshotSources } from "./dev/dev-watch.ts";

describe("snapshotSources", () => {
  it("includes the server file when it exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-watch-"));
    await mkdir(join(root, "routes"), { recursive: true });
    await writeFile(join(root, "routes", "index.tsx"), "export default 1;");
    await writeFile(join(root, "kamski.server.ts"), "export const hooks = {};");
    const ctx = {
      config: resolveConfig(),
      contentDirs: [],
      preparePlugins: [],
      root,
    } as unknown as DevContext;
    const snapshot = await snapshotSources(ctx);
    expect(snapshot.has(join(root, "kamski.server.ts"))).toBe(true);
    expect(snapshot.has(join(root, "routes", "index.tsx"))).toBe(true);
  });
});
