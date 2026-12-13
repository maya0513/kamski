// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const mountIslands = vi.fn(async (): Promise<number> => 0);

vi.mock("../src/client/islands.ts", () => ({ mountIslands }));

import { installClientNavigation, navigate } from "../src/client/navigation.ts";
import type { ImageManifest } from "../src/render/image.ts";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  mountIslands.mockClear();
});

describe("default island remount", () => {
  it("forwards the image manifest after a document swap", async () => {
    document.head.innerHTML = "<title>Shell</title>";
    document.body.innerHTML = "<main>home</main>";
    globalThis.history.pushState(null, "", "/");
    const imageManifest = { images: {} } as unknown as ImageManifest;
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      fetchHtml: async () =>
        "<!doctype html><html><head><title>Guide</title></head><body><main>guide</main></body></html>",
      imageManifest,
      lang: "en",
      routes: [
        { layout: "/", navigation: "client", pattern: "/", render: "static" },
        { layout: "/", navigation: "client", pattern: "/guide", render: "static" },
      ],
    });
    navigate("/guide");
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(mountIslands).toHaveBeenCalledWith({ imageManifest });
    uninstall();
  });
});
