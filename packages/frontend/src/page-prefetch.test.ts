import { describe, expect, it } from "vite-plus/test";
import { assertRouteModuleDeclarations, type RouteModule } from "./routing/manifest.ts";

const Page = (): null => null;
const declared = { freshFor: "30s", on: "intent" } as const;

describe("page prefetch declaration", () => {
  it("accepts intent prefetch beside spa and swap transports only", () => {
    const accepted: RouteModule[] = [
      { default: Page, navigation: "spa", prefetch: declared, render: "client" },
      { default: Page, prefetch: declared, render: "client" },
      { default: Page, navigation: "swap", prefetch: declared, render: "static" },
      { default: Page, navigation: "swap", prefetch: declared, render: "server" },
      {
        default: Page,
        navigation: "swap",
        prefetch: { freshFor: "500ms", on: "intent" },
        render: "static",
      },
      {
        default: Page,
        navigation: "swap",
        prefetch: { freshFor: "2m", on: "intent" },
        render: "static",
      },
    ];
    for (const mod of accepted) {
      expect(() => {
        assertRouteModuleDeclarations("/app", mod);
      }).not.toThrow();
    }
    const rejected: RouteModule[] = [
      { default: Page, navigation: "document", prefetch: declared, render: "client" },
      { default: Page, prefetch: declared, render: "static" },
      { default: Page, prefetch: declared },
    ];
    for (const mod of rejected) {
      expect(() => {
        assertRouteModuleDeclarations("/app", mod);
      }).toThrow("declares prefetch but does not navigate as spa or swap");
    }
  });

  it("rejects the old opt-out and malformed declarations", () => {
    const bogus = [
      "none",
      { freshFor: "30s", on: "viewport" },
      { on: "intent" },
      { freshFor: "soon", on: "intent" },
      { freshFor: "0s", on: "intent" },
      { freshFor: "6m", on: "intent" },
      { freshFor: 30, on: "intent" },
    ];
    for (const prefetch of bogus) {
      const mod = { default: Page, prefetch, render: "client" } as unknown as RouteModule;
      expect(() => {
        assertRouteModuleDeclarations("/app", mod);
      }).toThrow(/prefetch/u);
    }
    const extra = {
      default: Page,
      prefetch: { freshFor: "30s", on: "intent", when: "idle" },
      render: "client",
    } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/app", extra);
    }).toThrow('unknown field "when"');
  });
});
