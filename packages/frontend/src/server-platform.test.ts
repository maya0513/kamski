import { describe, expect, it } from "vite-plus/test";
import { binding, defineBindings, defineEnv, envVar } from "@kamski-js/core";
import { defineServer } from "./server-declaration.ts";
import { readClientEnvValues } from "./client/client-env.ts";
import { injectPlatformCtx, platformSummary, resolveServerPlatform } from "./server-platform.ts";

const appEnv = defineEnv({
  APP_NAME: envVar.string({ default: "kamski", expose: "client" }),
  APP_SECRET: envVar.secret({
    developmentDefault: "development-secret-value-that-is-long-enough",
    name: "APP_SECRET",
  }),
});
const appBindings = defineBindings({ DB: binding.d1() });

interface Ctx {
  bindings: { DB: { batch(): Promise<unknown[]>; prepare(): object } };
  env: { APP_NAME: string; APP_SECRET: string };
  site: string | undefined;
}

const declaration = defineServer<Ctx>({
  bindings: appBindings,
  createCtx: (platform) => ({ site: platform.site }),
  env: appEnv,
});

const fakeDb = { batch: async () => [], prepare: () => ({}) };

describe("resolveServerPlatform", () => {
  it("reads no client env values without a document", () => {
    expect(readClientEnvValues()).toEqual({});
  });

  it("resolves declared env and bindings and exposes only public env to the client", () => {
    const platform = resolveServerPlatform(declaration, {
      bindings: { DB: fakeDb },
      env: { APP_NAME: "console", APP_SECRET: "production-secret-value-that-is-long" },
      production: true,
      runtime: "workers",
      site: "https://example.com",
    });
    expect(platform.env).toEqual({
      APP_NAME: "console",
      APP_SECRET: "production-secret-value-that-is-long",
    });
    expect(platform.bindings).toEqual({ DB: fakeDb });
    expect(platform.clientEnv).toEqual({ APP_NAME: "console" });
    expect(platformSummary(declaration)).toEqual({
      bindings: [{ kind: "d1", name: "DB" }],
      clientEnvKeys: ["APP_NAME"],
      envKeys: ["APP_NAME", "APP_SECRET"],
    });
  });

  it("fails before the handler when a production env var is missing, naming only the key", () => {
    expect(() =>
      resolveServerPlatform(declaration, {
        bindings: { DB: fakeDb },
        env: {},
        production: true,
        runtime: "workers",
        site: undefined,
      }),
    ).toThrow("APP_SECRET");
  });

  it("requires declared bindings on Workers and when bindings are supplied", () => {
    expect(() =>
      resolveServerPlatform(declaration, {
        env: {},
        production: false,
        runtime: "workers",
        site: undefined,
      }),
    ).toThrow("DB (d1) binding is missing");
    expect(() =>
      resolveServerPlatform(declaration, {
        bindings: {},
        env: {},
        production: false,
        runtime: "test",
        site: undefined,
      }),
    ).toThrow("DB (d1) binding is missing");
  });

  it("allows unprovided bindings outside Workers when none are supplied", () => {
    const platform = resolveServerPlatform(declaration, {
      env: {},
      production: false,
      runtime: "node",
      site: undefined,
    });
    expect(platform.bindings).toEqual({ DB: undefined });
    expect(platform.clientEnv).toEqual({ APP_NAME: "kamski" });
  });

  it("resolves defaults when no env source is supplied at all", () => {
    const platform = resolveServerPlatform(declaration, {
      production: false,
      runtime: "node",
      site: undefined,
    });
    expect(platform.clientEnv).toEqual({ APP_NAME: "kamski" });
    expect(platform.bindings).toEqual({ DB: undefined });
  });

  it("resolves an empty platform without declarations", () => {
    const bare = defineServer<{ site: string | undefined }>({
      createCtx: (platform) => ({ site: platform.site }),
    });
    const platform = resolveServerPlatform(bare, {
      production: false,
      runtime: "build",
      site: undefined,
    });
    expect(platform.env).toEqual({});
    expect(platform.bindings).toEqual({});
    expect(platform.clientEnv).toEqual({});
    expect(platformSummary(bare)).toEqual({ bindings: [], clientEnvKeys: [], envKeys: [] });
  });
});

describe("injectPlatformCtx", () => {
  it("injects the declared env and bindings into the created ctx", () => {
    const platform = resolveServerPlatform(declaration, {
      bindings: { DB: fakeDb },
      env: {},
      production: false,
      runtime: "test",
      site: undefined,
    });
    const ctx = injectPlatformCtx({ site: undefined }, platform);
    expect(ctx.env).toEqual(platform.env);
    expect(ctx.bindings).toEqual({ DB: fakeDb });
  });

  it("rejects a createCtx result that returns env or bindings itself", () => {
    const platform = resolveServerPlatform(declaration, {
      env: {},
      production: false,
      runtime: "test",
      site: undefined,
    });
    expect(() => injectPlatformCtx({ env: {} }, platform)).toThrow("must not return env");
    expect(() => injectPlatformCtx({ bindings: {} }, platform)).toThrow("must not return bindings");
    expect(() => injectPlatformCtx(null, platform)).toThrow("createCtx must return an object");
  });
});
