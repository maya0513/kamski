// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mountIslands } from "../src/client/islands.ts";
import { Image, type ImageManifest } from "../src/render/image.ts";
import { setupPage } from "./client-helpers.tsx";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("mountIslands image manifest", () => {
  it("renders Image inside an island through the manifest", async () => {
    setupPage("only", { initial: 1 }, { ssr: "" });
    const manifest: ImageManifest = {
      "hero.png": {
        height: 6,
        variants: [{ format: "png", src: "/images/hero.png", width: 8 }],
        width: 8,
      },
    };
    await expect(
      mountIslands({
        imageManifest: manifest,
        importModule: async () => ({
          default: () => <Image alt="hero" src="hero.png" />,
        }),
      }),
    ).resolves.toBe(1);
    expect(document.querySelector("img")?.getAttribute("srcset")).toContain("/images/hero.png 8w");
  });
});
