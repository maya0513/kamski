import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";

describe("validated config freezing", () => {
  it("returns a deeply frozen validated config", () => {
    const config = resolveConfig({
      csp: { directives: { "connect-src": ["'self'"] } },
      requiredAssets: ["app.css"],
    });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.csp)).toBe(true);
    expect(Object.isFrozen(config.requiredAssets)).toBe(true);
    if (typeof config.csp === "object") {
      expect(Object.isFrozen(config.csp.directives)).toBe(true);
      expect(Object.isFrozen(config.csp.directives?.["connect-src"])).toBe(true);
    }
    expect(() => {
      config.title = "changed";
    }).toThrow(TypeError);
  });
});
