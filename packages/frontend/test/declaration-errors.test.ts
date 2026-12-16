import { describe, it } from "vite-plus/test";
import { expectPlainError, expectTypeError } from "../../../test/declaration-errors.ts";
import { resolveConfig } from "../src/config.ts";
import { defineFeed } from "../src/feed.ts";
import { assertBuildPluginContribution } from "../src/plugin-contribution.ts";
import { markdownRoute } from "../src/render/markdown.ts";
import { assertRouteModuleDeclarations, expandStaticPaths } from "../src/routing/manifest.ts";
import { assertPageMeta } from "../src/routing/page-meta.ts";

const Page = (): null => null;
const feedItems = async (): Promise<[]> => [];

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types in config declarations", () => {
    expectTypeError(() => resolveConfig({ images: { formats: [42] } } as never));
    expectPlainError(() => resolveConfig({ images: { formats: ["png"] } } as never));
    expectTypeError(() => resolveConfig({ images: { widths: ["640"] } } as never));
    expectTypeError(() => resolveConfig({ images: { quality: "80" } } as never));
    expectPlainError(() => resolveConfig({ images: { quality: 0 } }));
    expectTypeError(() => resolveConfig({ maxBodyBytes: "1024" } as never));
    expectPlainError(() => resolveConfig({ maxBodyBytes: 0 }));
  });

  it("raises TypeError for wrong types in pwa declarations", () => {
    const pwa = {
      backgroundColor: "#ffffff",
      icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
      name: "App",
      themeColor: "#000000",
    };
    expectTypeError(() => resolveConfig({ pwa: { ...pwa, name: 42 } } as never));
    expectTypeError(() => resolveConfig({ pwa: { ...pwa, themeColor: 42 } } as never));
    expectTypeError(() =>
      resolveConfig({
        pwa: { ...pwa, icons: [{ sizes: "any", src: 42, type: "image/svg+xml" }] },
      } as never),
    );
    expectTypeError(() => resolveConfig({ pwa: { ...pwa, icons: "icon" } } as never));
    expectPlainError(() => resolveConfig({ pwa: { ...pwa, icons: [] } }));
    expectTypeError(() => resolveConfig({ pwa: { ...pwa, precache: 42 } } as never));
    expectTypeError(() => resolveConfig({ pwa: { ...pwa, display: 42 } } as never));
  });

  it("raises TypeError for wrong types in feed and plugin declarations", () => {
    expectTypeError(() =>
      defineFeed({ link: 42 as never, path: "/feed.xml", title: "Feed" }, feedItems),
    );
    expectPlainError(() =>
      defineFeed({ link: "not a url", path: "/feed.xml", title: "Feed" }, feedItems),
    );
    expectTypeError(() =>
      defineFeed({ link: "https://example.com", path: 42 as never, title: "Feed" }, feedItems),
    );
    expectTypeError(() =>
      defineFeed({ link: "https://example.com", path: "/feed.xml", title: 42 as never }, feedItems),
    );
    expectTypeError(() => assertBuildPluginContribution("x", { outputs: "out" }));
    expectPlainError(() => assertBuildPluginContribution("x", { outputs: [] }));
  });

  it("raises TypeError for wrong types in page declarations", () => {
    expectTypeError(() => markdownRoute("---\ntrust: author\nrender: 42\n---\n# Body\n"));
    expectTypeError(() => markdownRoute("---\ntrust: author\nnavigation: 42\n---\n# Body\n"));
    expectTypeError(() => expandStaticPaths("/blog/[slug]", [{ params: { slug: 42 } }] as never));
    expectPlainError(() => assertPageMeta({ structuredData: { "@type": "" } }, "page /:"));
    expectTypeError(() => {
      assertRouteModuleDeclarations("/", { default: Page, render: 42 } as never);
    });
    expectTypeError(() => {
      assertRouteModuleDeclarations("/", { default: Page, navigation: 42 } as never);
    });
    expectTypeError(() => {
      assertRouteModuleDeclarations("/blog/[slug]", {
        default: Page,
        render: "static",
        sitemap: [42],
      } as never);
    });
  });
});
