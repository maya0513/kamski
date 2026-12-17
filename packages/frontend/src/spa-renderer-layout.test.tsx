// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createClientPageRenderer } from "./client/spa.ts";
import { Image, type ImageManifest } from "./render/image.ts";
import { notFound } from "./routing/load.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { itemMatch, resetClientRoot, setupClientRoot } from "./client.test-helpers.tsx";

let root: HTMLDivElement;

beforeEach(() => {
  root = setupClientRoot("/items/7?tab=info");
});

afterEach(resetClientRoot);

describe("layout-declared page states", () => {
  const manifest: ImageManifest = {
    "hero.png": {
      height: 6,
      variants: [
        { format: "webp", src: "/images/hero-4w.webp", width: 4 },
        { format: "png", src: "/images/hero.png", width: 8 },
      ],
      width: 8,
    },
  };

  it("inherits loading, error, and notFound from the nearest declaring layout", async () => {
    let rejectLoad!: (error: Error) => void;
    const failing = createClientPageRenderer({
      defaultTitle: "App",
      imageManifest: manifest,
      importModule: async () => ({
        default: () => <main>never</main>,
        layouts: [
          {
            error: () => <p>outer error</p>,
            loading: () => <p>outer loading</p>,
            notFound: () => <p>outer missing</p>,
          },
          { error: () => <p>inner error</p> },
        ],
        page: {
          load: async (): Promise<never> =>
            new Promise((_resolve, reject) => {
              rejectLoad = reject;
            }),
        },
      }),
      root,
    });
    const shown = failing.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    await flush();
    expect(root.textContent).toContain("outer loading");
    rejectLoad(new Error("offline"));
    await shown;
    expect(root.textContent).toContain("inner error");

    const missing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        layouts: [
          {
            notFound: (props: Record<string, unknown>) => (
              <p>outer missing {props.pathname as string}</p>
            ),
          },
          {},
        ],
        page: { load: () => notFound() },
      }),
      root,
    });
    await missing.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("outer missing /items/7");
  });

  it("prefers the page declaration over layout declarations", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        layouts: [{ notFound: () => <p>layout missing</p> }],
        page: { load: () => notFound(), notFound: () => <p>page missing</p> },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("page missing");
  });

  it("falls back to the plain not found text when the declared component throws", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: {
          load: () => notFound(),
          notFound: () => {
            throw new Error("missing broke");
          },
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("Not found.");
  });

  it("renders Image through the manifest in the page and its states", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      imageManifest: manifest,
      importModule: async () => ({
        default: () => (
          <main>
            <Image alt="hero" src="hero.png" />
          </main>
        ),
        page: { load: () => ({}) },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.querySelector("img")?.getAttribute("srcset")).toContain("/images/hero.png 8w");
    expect(root.querySelector("source")?.getAttribute("srcset")).toContain("hero-4w.webp");
  });
});
