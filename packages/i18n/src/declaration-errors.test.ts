import { describe, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { validateI18nConfig } from "./config.ts";

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", () => {
    expectTypeError(() => validateI18nConfig({ locales: [42] }, "en"));
    expectPlainError(() => validateI18nConfig({ locales: ["not a tag"] }, "en"));
    expectTypeError(() => validateI18nConfig({ locales: ["en"], messageFormat: 42 }, "en"));
    expectPlainError(() => validateI18nConfig({ locales: ["en"], messageFormat: "fancy" }, "en"));
  });
});
