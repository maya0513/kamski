import { describe, expect, it } from "vite-plus/test";
import { importModuleBySrc } from "../src/client/import-module.ts";

describe("importModuleBySrc", () => {
  it("imports the module at the given source", async () => {
    const mod = (await importModuleBySrc(
      "data:text/javascript,export const value = 42;",
    )) as { value: number };
    expect(mod.value).toBe(42);
  });
});
