import { describe, expect, it } from "vite-plus/test";
import { assertRouteModuleDeclarations, type RouteModule } from "./routing/manifest.ts";

const Page = (): null => null;

describe("page prefetch declaration", () => {
  it("accepts prefetch none on spa pages and rejects it elsewhere", () => {
    expect(() => {
      assertRouteModuleDeclarations("/app", {
        default: Page,
        navigation: "spa",
        prefetch: "none",
        render: "client",
      });
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/app", { default: Page, prefetch: "none", render: "client" });
    }).not.toThrow();
    const bogus = { default: Page, prefetch: "hover", render: "client" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/app", bogus);
    }).toThrow('must declare prefetch as "none"');
    const rejected: RouteModule[] = [
      { default: Page, navigation: "document", prefetch: "none", render: "client" },
      { default: Page, navigation: "swap", prefetch: "none", render: "server" },
      { default: Page, prefetch: "none" },
    ];
    for (const mod of rejected) {
      expect(() => {
        assertRouteModuleDeclarations("/app", mod);
      }).toThrow('declares prefetch "none" but does not navigate as an spa');
    }
  });
});
