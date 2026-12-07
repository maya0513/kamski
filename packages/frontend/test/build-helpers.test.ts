import { describe, expect, it } from "vite-plus/test";
import { navigationSpread } from "../src/build-helpers.ts";

describe("navigationSpread", () => {
  it("passes the loader as the navigation source for island-less pages when enabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: true }),
    ).toEqual({ navigationSrc: "/assets/client.js" });
  });

  it("stays empty when navigation is disabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: false }),
    ).toEqual({});
  });

  it("stays empty for pages with islands (the loader script covers them)", () => {
    expect(
      navigationSpread({ islandCount: 2, loaderSrc: "/assets/client.js", navigation: true }),
    ).toEqual({});
  });

  it("stays empty when no loader was built", () => {
    expect(navigationSpread({ islandCount: 0, loaderSrc: undefined, navigation: true })).toEqual(
      {},
    );
  });
});
