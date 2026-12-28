import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { outcomeToResponse } from "./dev/dev-render.ts";
import { createWatcherState } from "./dev/dev-watcher-state.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";
import { appWith } from "./fixture.test-helpers.ts";

function fakeState() {
  const module = fakeModule();
  return {
    buildModule: module,
    config: resolveConfig(),
    feeds: new Map(),
    hasError: false,
    hasNotfound: false,
    module,
    pages: null,
    stylesheets: [],
  } as never;
}

async function settle(ms = 30): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

describe("final dev edge branches 5", () => {
  it("injects dev scripts without a nonce when csp is off", async () => {
    const state = fakeState();
    (state as { config: unknown }).config = resolveConfig({ csp: false });
    const response = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: { page: { bodyHtml: "<p>hi</p>", islands: [] }, title: "T" },
      state,
    });
    const text = await response?.text();
    expect(text).toContain("/__kamski/reload");
    expect(text).not.toContain("nonce=");
  });

  it("keeps the watcher snapshot when convention dirs break", async () => {
    const root = await appWith({ routes: "not a directory\n" });
    const ctx = fakeDevContext(root);
    const watcher = createWatcherState(ctx);
    const before = new Map([["keep", "1"]]);
    watcher.snapshot = before;
    watcher.pendingEvents = [{ event: "change", file: join(root, "routes") }];
    watcher.schedule();
    await settle(200);
    expect(watcher.snapshot).toBe(before);
    expect(ctx.stats.watchFailures).toBe(1);
  });
});
