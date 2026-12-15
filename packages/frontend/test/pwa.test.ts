import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import {
  devServiceWorkerSource,
  pwaManifestSource,
  serviceWorkerRegisterSource,
  serviceWorkerSource,
} from "../src/pwa.ts";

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
    expect(config.pwa?.precache).toBeUndefined();
    expect(resolveConfig({ pwa: { ...pwa, precache: "shell" } }).pwa?.precache).toBe("shell");
    expect(resolveConfig({ pwa: { ...pwa, precache: "all" } }).pwa?.precache).toBe("all");
    expect(pwaManifestSource(pwa, "en")).toContain('"start_url": "/"');
    const worker = serviceWorkerSource({
      cacheName: "kamski-test",
      offline: "/offline",
      precache: ["/", "/offline"],
    });
    expect(worker).toContain('url.pathname.startsWith("/api/")');
    expect(worker).toContain('event.request.mode === "navigate"');
    expect(devServiceWorkerSource()).toContain("caches.delete");
    expect(serviceWorkerSource({ cacheName: "x", precache: ["/"] })).toContain("OFFLINE = null");
    const full = resolveConfig({
      pwa: {
        ...pwa,
        description: "Notes",
        display: "fullscreen",
        icons: [{ purpose: "any", sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
        shortName: "Notes",
        startUrl: "/home",
      },
    });
    expect(full.pwa?.display).toBe("fullscreen");
    for (const display of ["standalone", "minimal-ui", "browser"] as const) {
      expect(resolveConfig({ pwa: { ...pwa, display } }).pwa?.display).toBe(display);
    }
    expect(pwaManifestSource(full.pwa as never, "ja")).toContain('"short_name": "Notes"');
    expect(serviceWorkerRegisterSource()).toContain('register("/sw.js")');
  });

  it("rejects shapes that do not fit", () => {
    expect(() => resolveConfig({ pwa: { ...pwa, themeColor: "red" } })).toThrow(
      "pwa.themeColor must be a hex color",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, icons: [] } })).toThrow(
      "pwa.icons must declare at least one icon",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, display: "wide" } as never })).toThrow(
      "pwa.display must be",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, offline: "offline" } })).toThrow(
      "pwa.offline must be a root-relative path",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, name: "" } })).toThrow(
      "pwa.name must be a non-empty string",
    );
    expect(() => resolveConfig({ pwa: { ...pwa, bogus: 1 } as never })).toThrow(
      'unknown key "pwa.bogus"',
    );
    expect(() =>
      resolveConfig({ pwa: { ...pwa, icons: [{ ...pwa.icons[0], bogus: 1 }] } as never }),
    ).toThrow('unknown key "pwa.icons[0].bogus"');
    expect(() => resolveConfig({ pwa: { ...pwa, precache: "images" } as never })).toThrow(
      'pwa.precache must be "shell" or "all"',
    );
  });
});
