import { describe, expect, it } from "vite-plus/test";
import { assertServerEntryModule } from "../src/server/server-entry-module.ts";

const fakeEntryModule = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  endpointList: [],
  enumerateStaticPaths: async (): Promise<Record<string, never>> => {
    await Promise.resolve();
    return {};
  },
  executeBackend: async (): Promise<null> => {
    await Promise.resolve();
    return null;
  },
  features: { endpointCount: 0, hasLoad: false },
  hooks: null,
  islandTriggers: { Counter: "load", Static: "none" },
  layoutDeclarations: { "/": true },
  middleware: null,
  openApiDocument: null,
  pageDeclarations: {},
  renderAll: async (): Promise<never[]> => {
    await Promise.resolve();
    return [];
  },
  renderFeeds: async (): Promise<never[]> => {
    await Promise.resolve();
    return [];
  },
  renderRoute: async (): Promise<never> => {
    await Promise.resolve();
    throw new Error("unused");
  },
  renderRuntimeRoute: async (): Promise<never> => {
    await Promise.resolve();
    throw new Error("unused");
  },
  ...overrides,
});

describe("assertServerEntryModule", () => {
  it("accepts a well-formed entry module", () => {
    const mod = fakeEntryModule();
    expect(assertServerEntryModule(mod)).toBe(mod);
    const withOptionals = fakeEntryModule({
      bindEnv: () => undefined,
      hooks: {},
      middleware: async (): Promise<Response> => {
        await Promise.resolve();
        return new Response();
      },
      openApiDocument: {},
    });
    expect(assertServerEntryModule(withOptionals)).toBe(withOptionals);
  });

  it("rejects a module that is not an object", () => {
    expect(() => assertServerEntryModule(null)).toThrow("kamski server entry must be an object");
    expect(() => assertServerEntryModule("x")).toThrow("kamski server entry must be an object");
  });

  it("rejects a module missing any of the entry functions", () => {
    for (const name of [
      "renderAll",
      "renderRoute",
      "renderRuntimeRoute",
      "executeBackend",
      "renderFeeds",
      "enumerateStaticPaths",
    ]) {
      const mod = fakeEntryModule({ [name]: undefined });
      expect(() => assertServerEntryModule(mod)).toThrow(
        new TypeError(
          `kamski server entry is missing the ${name} function: the generated entry does not match this version of the framework`,
        ),
      );
    }
  });

  it("rejects malformed non-function members", () => {
    expect(() => assertServerEntryModule(fakeEntryModule({ bindEnv: 1 }))).toThrow(
      "kamski server entry bindEnv must be a function",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ pageDeclarations: null }))).toThrow(
      "kamski server entry pageDeclarations must be an object",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ layoutDeclarations: null }))).toThrow(
      "kamski server entry layoutDeclarations must be an object",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ endpointList: {} }))).toThrow(
      "kamski server entry endpointList must be an array",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ features: null }))).toThrow(
      "kamski server entry features must be an object",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ middleware: 1 }))).toThrow(
      "kamski server entry middleware must be a function or null",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ hooks: 1 }))).toThrow(
      "kamski server entry hooks must be an object or null",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ hooks: undefined }))).toThrow(
      "kamski server entry hooks must be an object or null",
    );
    expect(() => assertServerEntryModule(fakeEntryModule({ openApiDocument: 1 }))).toThrow(
      "kamski server entry openApiDocument must be an object or null",
    );
    for (const islandTriggers of [null, [], { Counter: 1 }, { Counter: "later" }]) {
      expect(() => assertServerEntryModule(fakeEntryModule({ islandTriggers }))).toThrow(
        "kamski server entry islandTriggers must map island names to hydrate triggers",
      );
    }
  });
});
