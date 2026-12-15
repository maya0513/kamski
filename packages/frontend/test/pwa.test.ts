import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { pwaManifestSource, serviceWorkerSource } from "../src/pwa.ts";

const pwa = {
  backgroundColor: "#ffffff",
  icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
  name: "Field Notes",
  offline: "/offline",
  themeColor: "#111111",
};

describe("pwa config", () => {
  it("validates the declaration and renders manifest and worker", () => {
    const config = resolveConfig({ pwa });
    expect(config.pwa?.name).toBe("Field Notes");
    expect(pwaManifestSource(pwa, "en")).toContain('"start_url": "/"');
    const worker = serviceWorkerSource({
      cacheName: "kamski-test",
      offline: "/offline",
      precache: ["/", "/offline"],
    });
    expect(worker).toContain('url.pathname.startsWith("/api/")');
    expect(worker).toContain('event.request.mode === "navigate"');
  });

  it("rejects shapes that do not fit", () => {
    expect(() => resolveConfig({ pwa: { ...pwa, themeColor: "red" } })).toThrow(
      "pwa.themeColor must be a hex color",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, icons: [] } })).toThrow(
      "pwa.icons must declare at least one icon",
    );
  });
});
