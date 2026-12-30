import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  binding,
  bindingSummary,
  defineBindings,
  resolveBindings,
  type ResolvedBindings,
} from "./bindings.ts";
import {
  clientEnvValues,
  defineEnv,
  envVar,
  exposedEnvKeys,
  resolveEnv,
  type ClientEnv,
} from "./env-declaration.ts";
import { defineDeferred } from "./env.ts";

const DEV_SECRET = "development-secret-value-that-is-long-enough";

describe("client-exposed env vars", () => {
  it("exposes only the vars declared with expose client", () => {
    const declaration = defineEnv({
      APP_NAME: envVar.string({ default: "kamski", expose: "client" }),
      FEATURE: envVar.boolean({ default: false, expose: "client" }),
      SESSION_SECRET: envVar.secret({
        developmentDefault: DEV_SECRET,
        name: "SESSION_SECRET",
      }),
    });
    const resolved = resolveEnv(declaration, {}, { production: false });
    expect(exposedEnvKeys(declaration)).toEqual(["APP_NAME", "FEATURE"]);
    expect(clientEnvValues(declaration, resolved)).toEqual({
      APP_NAME: "kamski",
      FEATURE: false,
    });
    expectTypeOf<ClientEnv<typeof declaration.shape>>().toEqualTypeOf<{
      readonly APP_NAME: string;
      readonly FEATURE: boolean;
    }>();
  });

  it("rejects exposing a secret and unknown expose values", () => {
    expect(() =>
      envVar.secret({
        developmentDefault: DEV_SECRET,
        expose: "client",
        name: "SESSION_SECRET",
      } as never),
    ).toThrow("env var secret cannot declare expose");
    expect(() => envVar.string({ expose: "public" as never })).toThrow(
      'env var string expose must be "client" when declared',
    );
    expect(() =>
      defineEnv({
        SESSION_SECRET: {
          expose: "client",
          kind: "secret",
          parse: () => ({ value: DEV_SECRET }),
          [Symbol.for("kamski.envVarSpec")]: true,
        } as never,
      }),
    ).toThrow("env var SESSION_SECRET is a secret and cannot declare expose");
    expect(() =>
      defineEnv({
        APP_NAME: {
          expose: "public",
          kind: "string",
          parse: () => ({ value: "x" }),
          [Symbol.for("kamski.envVarSpec")]: true,
        } as never,
      }),
    ).toThrow('env var APP_NAME expose must be "client" when declared');
  });

  it("resolves development defaults only outside production", () => {
    const declaration = defineEnv({
      SESSION_SECRET: envVar.secret({
        developmentDefault: DEV_SECRET,
        name: "SESSION_SECRET",
      }),
    });
    expect(resolveEnv(declaration, {}, { production: false }).SESSION_SECRET).toBe(DEV_SECRET);
    expect(() => resolveEnv(declaration, {}, { production: true })).toThrow(
      "SESSION_SECRET must be set in production",
    );
  });
});

describe("bindings declaration", () => {
  const declaration = defineBindings({
    CACHE: binding.kv(),
    DB: binding.d1(),
    PHOTOS: binding.r2(),
    TASKS: binding.queue(),
  });

  it("summarizes the declared bindings in declaration order", () => {
    expect(bindingSummary(undefined)).toEqual([]);
    expect(bindingSummary(declaration)).toEqual([
      { kind: "kv", name: "CACHE" },
      { kind: "d1", name: "DB" },
      { kind: "r2", name: "PHOTOS" },
      { kind: "queue", name: "TASKS" },
    ]);
    expectTypeOf<ResolvedBindings<typeof declaration.shape>["DB"]>().toExtend<{
      prepare: unknown;
    }>();
  });

  it("resolves present bindings and names missing or invalid ones", () => {
    const db = { batch: () => undefined, prepare: () => undefined },
      cache = { delete: () => undefined, get: () => undefined, put: () => undefined },
      photos = {
        delete: () => undefined,
        get: () => undefined,
        head: () => undefined,
        list: () => undefined,
        put: () => undefined,
      },
      tasks = { send: () => undefined };
    const resolved = resolveBindings(declaration, {
      CACHE: cache,
      DB: db,
      PHOTOS: photos,
      TASKS: tasks,
    });
    expect(resolved.DB).toBe(db);
    expect(Object.keys(resolved)).toEqual(["CACHE", "DB", "PHOTOS", "TASKS"]);
    expect(Object.isFrozen(resolved)).toBe(true);
    expect(() => resolveBindings(declaration, { CACHE: cache, DB: db })).toThrow(
      "bindings declaration is not satisfied:\n- PHOTOS (r2) binding is missing\n- TASKS (queue) binding is missing",
    );
    expect(() =>
      resolveBindings(declaration, { CACHE: {}, DB: db, PHOTOS: photos, TASKS: tasks }),
    ).toThrow("CACHE (kv) binding does not provide the declared interface");
    const partial = resolveBindings(declaration, { DB: db }, { required: false });
    expect(partial.DB).toBe(db);
    expect(partial.CACHE).toBeUndefined();
    expect(Object.keys(partial)).toEqual(["CACHE", "DB", "PHOTOS", "TASKS"]);
    expect(() => resolveBindings(declaration, { CACHE: {} }, { required: false })).toThrow(
      "CACHE (kv) binding does not provide the declared interface",
    );
  });

  it("rejects invalid binding declarations", () => {
    expect(() => defineBindings({})).toThrow("defineBindings must declare at least one binding");
    expect(() => defineBindings({ "bad-name": binding.d1() })).toThrow(
      'binding name must be an environment variable name such as "DB": bad-name',
    );
    expect(() => defineBindings({ ASSETS: binding.kv() })).toThrow(
      "binding name ASSETS is reserved",
    );
    expect(() => defineBindings({ DB: { kind: "d1" } as never })).toThrow(
      "binding DB must be declared with binding.*",
    );
    expect(() =>
      defineBindings({
        DB: { kind: "sql", [Symbol.for("kamski.bindingSpec")]: true } as never,
      }),
    ).toThrow("binding DB must be declared with binding.*");
    const brand = Symbol.for("kamski.bindingSpec");
    const foreign = defineBindings({ DB: { kind: "d1", [brand]: true } as never });
    expect(bindingSummary(foreign)).toEqual([{ kind: "d1", name: "DB" }]);
  });
});

describe("deferred binding identity", () => {
  it("accepts a second bind carrying the same declared values", () => {
    const deferred = defineDeferred((env) => env);
    deferred.bind({ SESSION_SECRET: "value" }, { production: false });
    deferred.bind({ SESSION_SECRET: "value" }, { production: false });
    deferred.bind({ SESSION_SECRET: "other" }, { production: false });
    expect(deferred.get()).toEqual({ SESSION_SECRET: "other" });
    deferred.bind({ SESSION_SECRET: "value" }, { production: true });
    expect(deferred.get()).toEqual({ SESSION_SECRET: "value" });
    deferred.bind({ SESSION_SECRET: "other" }, { production: false });
    expect(deferred.get()).toEqual({ SESSION_SECRET: "value" });
    expect(() => {
      deferred.bind({ SESSION_SECRET: "other" }, { production: true });
    }).toThrow("different environment object");
  });

  it("rejects a differently keyed production environment", () => {
    const keyed = defineDeferred((env) => env);
    keyed.bind({ A: "1" }, { production: true });
    expect(() => {
      keyed.bind({ B: "1" }, { production: true });
    }).toThrow("different environment object");
    expect(() => {
      keyed.bind(null, { production: true });
    }).toThrow("different environment object");
    const scalar = defineDeferred((env) => env);
    scalar.bind("bound", { production: true });
    expect(() => {
      scalar.bind("other", { production: true });
    }).toThrow("different environment object");
  });
});
