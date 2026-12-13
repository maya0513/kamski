import { describe, expect, it } from "vite-plus/test";
import { kamskiPlugin } from "../src/vite.ts";

describe("kamskiPlugin", () => {
  it("pins JSX to the Preact automatic runtime", () => {
    const plugin = kamskiPlugin();
    expect(plugin.name).toBe("kamski");
    if (typeof plugin.config !== "function") {
      throw new TypeError("config hook missing");
    }
    const hook = plugin.config as unknown as (
      config: Record<string, unknown>,
      env: { command: string; mode: string },
    ) => unknown;
    const config = hook({}, { command: "build", mode: "production" });
    expect(config).toEqual({
      oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    });
  });
});
