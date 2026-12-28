import { describe, expect, it } from "vite-plus/test";
import {
  bindDeferred,
  defineDeferred,
  defineSecret,
  lookupEnv,
  resolvePreviousSecrets,
  resolveSecret,
} from "./env.ts";
import { defineDeferredEnv, defineEnv, envVar, resolveEnv } from "./env-declaration.ts";

const DEV_SECRET = "development-secret-value-that-is-long";

describe("secrets and deferred values", () => {
  it("declares and resolves secrets", () => {
    const spec = defineSecret({
      developmentDefault: DEV_SECRET,
      name: "SESSION_SECRET",
      previousName: "SESSION_SECRET_PREVIOUS",
    });
    expect(Object.isFrozen(spec)).toBe(true);
    expect(resolveSecret(spec, undefined)).toBe(DEV_SECRET);
    expect(resolveSecret(spec, { SESSION_SECRET: DEV_SECRET })).toBe(DEV_SECRET);
    expect(() => resolveSecret(spec, {})).toThrow("SESSION_SECRET must be set in production");
    expect(() => resolveSecret(spec, { SESSION_SECRET: "short" })).toThrow(
      "SESSION_SECRET must be at least 32 bytes",
    );
    expect(resolvePreviousSecrets(spec, {})).toEqual([]);
    expect(resolvePreviousSecrets(spec, { SESSION_SECRET_PREVIOUS: DEV_SECRET })).toEqual([
      DEV_SECRET,
    ]);
    expect(() => resolvePreviousSecrets(spec, { SESSION_SECRET_PREVIOUS: "short" })).toThrow(
      "SESSION_SECRET_PREVIOUS must be at least 32 bytes",
    );
    const withoutPrevious = defineSecret({ developmentDefault: DEV_SECRET, name: "S" });
    expect(resolvePreviousSecrets(withoutPrevious, {})).toEqual([]);
  });

  it("rejects invalid secret declarations", () => {
    expect(() => defineSecret({ developmentDefault: DEV_SECRET, name: "" })).toThrow(
      "secret name must be a non-empty string",
    );
    expect(() => defineSecret({ developmentDefault: "short", name: "S" })).toThrow(
      "S development default must be at least 32 bytes",
    );
    expect(() =>
      defineSecret({ developmentDefault: DEV_SECRET, name: "S", previousName: "" }),
    ).toThrow("previous secret name must be a non-empty string");
    expect(() =>
      defineSecret({ developmentDefault: DEV_SECRET, name: "S", previousName: "S" }),
    ).toThrow("previous secret name must differ from the secret name");
  });

  it("looks values up in bound and process environments", () => {
    expect(lookupEnv("MISSING", {})).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", { A: "1", B: 2 })).toEqual({ production: true, value: "1" });
    expect(lookupEnv("B", { B: 2 })).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", null)).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", { A: "" })).toEqual({ production: true, value: undefined });
    const previous = process.env.KAMSKI_TEST_ENV_VALUE;
    process.env.KAMSKI_TEST_ENV_VALUE = "from-process";
    try {
      expect(lookupEnv("KAMSKI_TEST_ENV_VALUE", undefined).value).toBe("from-process");
    } finally {
      if (previous === undefined) {
        delete process.env.KAMSKI_TEST_ENV_VALUE;
      } else {
        process.env.KAMSKI_TEST_ENV_VALUE = previous;
      }
    }
  });

  it("initializes deferred values once", () => {
    let calls = 0;
    const deferred = defineDeferred((env) => {
      calls += 1;
      return env;
    });
    deferred.bind({ bound: true });
    expect(deferred.get()).toEqual({ bound: true });
    expect(deferred.get()).toEqual({ bound: true });
    expect(calls).toBe(1);
    const lazy = defineDeferred(() => "lazy");
    expect(lazy.get()).toBe("lazy");
    let undefinedCalls = 0;
    const unbound = defineDeferred((env) => {
      undefinedCalls += 1;
      return env;
    });
    unbound.bind(undefined);
    expect(undefinedCalls).toBe(0);
    unbound.bind({ bound: true });
    expect(unbound.get()).toEqual({ bound: true });
    expect(undefinedCalls).toBe(1);
    const unboundLazy = defineDeferred((env) => env);
    unboundLazy.bind(undefined);
    expect(unboundLazy.get()).toBeUndefined();
  });

  it("rejects a bind that arrives after get initialized without an environment", () => {
    const deferred = defineDeferred((env) => env);
    expect(deferred.get()).toBeUndefined();
    deferred.bind(undefined);
    expect(() => {
      deferred.bind({ bound: true });
    }).toThrow(
      "bind(env) arrived after get() had already initialized the value without an environment",
    );
    expect(() => {
      deferred.bind({ bound: true });
    }).toThrow("call bind(env) before the first get()");
    expect(deferred.get()).toBeUndefined();
  });

  it("accepts rebinding the same environment and rejects a different one", () => {
    let calls = 0;
    const env = { bound: true };
    const deferred = defineDeferred((bound) => {
      calls += 1;
      return bound;
    });
    deferred.bind(env);
    deferred.bind(env);
    expect(deferred.get()).toBe(env);
    deferred.bind(env);
    expect(calls).toBe(1);
    expect(() => {
      deferred.bind({ bound: true });
    }).toThrow(
      "received a different environment object than the one the value was initialized with",
    );
    expect(() => {
      deferred.bind({ bound: true });
    }).toThrow("pass the same env object to every bind call");
    expect(deferred.get()).toBe(env);
  });
});

describe("defineEnv and resolveEnv", () => {
  const declaration = defineEnv({
    APP_ENV: envVar.enum(["development", "production"], { default: "development" }),
    DEBUG: envVar.boolean({ default: false }),
    ORIGIN: envVar.url({ developmentDefault: "http://localhost:5173" }),
    PORT: envVar.number({ default: 8080, int: true, max: 65_535, min: 1 }),
    SESSION_SECRET: envVar.secret(
      defineSecret({ developmentDefault: DEV_SECRET, name: "SESSION_SECRET" }),
    ),
    TAGLINE: envVar.string({ minLength: 3, optional: true }),
  });

  it("resolves typed values with defaults outside production", () => {
    const resolved = resolveEnv(declaration, undefined);
    expect(resolved.APP_ENV).toBe("development");
    expect(resolved.DEBUG).toBe(false);
    expect(resolved.ORIGIN).toBe("http://localhost:5173");
    expect(resolved.PORT).toBe(8080);
    expect(resolved.SESSION_SECRET).toBe(DEV_SECRET);
    expect(resolved.TAGLINE).toBeUndefined();
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it("resolves bound values and requires production values", () => {
    const resolved = resolveEnv(declaration, {
      APP_ENV: "production",
      DEBUG: "1",
      ORIGIN: "https://example.com",
      PORT: "3000",
      SESSION_SECRET: DEV_SECRET,
      TAGLINE: "hello",
    });
    expect(resolved).toMatchObject({
      APP_ENV: "production",
      DEBUG: true,
      ORIGIN: "https://example.com",
      PORT: 3000,
      TAGLINE: "hello",
    });
    expect(() => resolveEnv(declaration, {})).toThrow("ORIGIN must be set in production");
    expect(() => resolveEnv(declaration, {})).toThrow("SESSION_SECRET must be set in production");
  });

  it("collects every problem without naming values", () => {
    let message = "";
    try {
      resolveEnv(declaration, {
        APP_ENV: "staging",
        DEBUG: "yes",
        ORIGIN: "not a url",
        PORT: "99999",
        SESSION_SECRET: "short-secret-value",
        TAGLINE: "hi",
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("environment declaration is not satisfied");
    expect(message).toContain("APP_ENV must be one of development, production");
    expect(message).toContain("DEBUG must be a boolean (true, false, 1, or 0)");
    expect(message).toContain("ORIGIN must be an absolute URL");
    expect(message).toContain("PORT must be at most 65535");
    expect(message).toContain("SESSION_SECRET must be at least 32 bytes");
    expect(message).toContain("TAGLINE must be at least 3 characters");
    expect(message).not.toContain("short-secret-value");
    expect(message).not.toContain("staging");
  });

  it("parses each declared kind strictly", () => {
    const kinds = defineEnv({
      FLAG: envVar.boolean(),
      NAME: envVar.string({ pattern: /^[a-z]+$/gu }),
      RATIO: envVar.number({ max: 1, min: 0 }),
      WORKERS: envVar.number({ int: true }),
    });
    expect(resolveEnv(kinds, { FLAG: "0", NAME: "abc", RATIO: "0.5", WORKERS: "4" })).toEqual({
      FLAG: false,
      NAME: "abc",
      RATIO: 0.5,
      WORKERS: 4,
    });
    expect(resolveEnv(kinds, { FLAG: "false", NAME: "abc", RATIO: "1e0", WORKERS: "-2" })).toEqual({
      FLAG: false,
      NAME: "abc",
      RATIO: 1,
      WORKERS: -2,
    });
    expect(() =>
      resolveEnv(kinds, { FLAG: "true", NAME: "ABC", RATIO: "2", WORKERS: "1.5" }),
    ).toThrow("NAME must match the declared pattern");
    expect(() =>
      resolveEnv(kinds, { FLAG: "true", NAME: "abc", RATIO: "-1", WORKERS: "x" }),
    ).toThrow("RATIO must be at least 0");
    expect(() =>
      resolveEnv(kinds, { FLAG: "true", NAME: "abc", RATIO: "0.5", WORKERS: "1.5" }),
    ).toThrow("WORKERS must be an integer");
    expect(() =>
      resolveEnv(kinds, { FLAG: "true", NAME: "abc", RATIO: "0x1", WORKERS: "1" }),
    ).toThrow("RATIO must be a number");
    expect(() =>
      resolveEnv(kinds, { FLAG: "true", NAME: "abc", RATIO: "1e999", WORKERS: "1" }),
    ).toThrow("RATIO must be a finite number");
    const required = defineEnv({ NEEDED: envVar.string() });
    expect(() => resolveEnv(required, {})).toThrow("NEEDED must be set");
  });

  it("rejects invalid declarations", () => {
    expect(() => defineEnv({})).toThrow("at least one declared variable");
    expect(() => defineEnv({ "1BAD": envVar.string() })).toThrow("env var name must be");
    expect(() => defineEnv({ GOOD: "x" as never })).toThrow("must be declared with envVar");
    expect(() => defineEnv({ GOOD: null as never })).toThrow("must be declared with envVar");
    expect(() =>
      defineEnv({
        OTHER: envVar.secret(defineSecret({ developmentDefault: DEV_SECRET, name: "SECRET" })),
      }),
    ).toThrow("declare the secret under its own name");
    expect(() => envVar.string({ bogus: true } as never)).toThrow("unknown option");
    expect(() => envVar.number({ bogus: true } as never)).toThrow("unknown option");
    expect(() => envVar.boolean({ bogus: true } as never)).toThrow("unknown option");
    expect(() => envVar.url({ bogus: true } as never)).toThrow("unknown option");
    expect(() => envVar.enum(["a"], { bogus: true } as never)).toThrow("unknown option");
    expect(() => envVar.string({ default: "a", optional: true })).toThrow("at most one of");
    expect(() => envVar.string({ optional: "yes" as never })).toThrow("optional must be a boolean");
    expect(() => envVar.string({ default: "a", minLength: 3 })).toThrow("default does not satisfy");
    expect(() => envVar.string({ minLength: -1 })).toThrow("non-negative integer");
    expect(() => envVar.string({ pattern: "x" as never })).toThrow("must be a RegExp");
    expect(() => envVar.number({ int: "yes" as never })).toThrow("int must be a boolean");
    expect(() => envVar.number({ min: Number.POSITIVE_INFINITY })).toThrow("finite number");
    expect(() => envVar.number({ max: Number.NaN })).toThrow("finite number");
    expect(() => envVar.number({ max: 1, min: 2 })).toThrow("min must not exceed max");
    expect(() => envVar.enum([])).toThrow("distinct non-empty strings");
    expect(() => envVar.enum(["a", "a"])).toThrow("distinct non-empty strings");
    expect(() => envVar.enum([""])).toThrow("distinct non-empty strings");
    expect(() => envVar.enum("a" as never)).toThrow("distinct non-empty strings");
    expect(() => envVar.secret({ developmentDefault: "short", name: "S" })).toThrow(
      "at least 32 bytes",
    );
  });

  it("defers resolution until the env is bound", () => {
    const deferred = defineDeferredEnv(declaration);
    deferred.bind({
      ORIGIN: "https://example.com",
      SESSION_SECRET: DEV_SECRET,
    });
    expect(deferred.get().ORIGIN).toBe("https://example.com");
    expect(deferred.get().PORT).toBe(8080);
  });
});

describe("bindDeferred", () => {
  it("binds every enumerated deferred value in order with the same env", () => {
    const order: string[] = [],
      env = { bound: true },
      first = defineDeferred((bound) => {
        order.push("first");
        return bound;
      }),
      wrapper = {
        bind: (bound: unknown): void => {
          order.push("wrapper");
          expect(bound).toBe(env);
        },
      },
      last = defineDeferred((bound) => {
        order.push("last");
        return bound;
      });
    bindDeferred(env, [first, wrapper, last]);
    expect(order).toEqual(["first", "wrapper", "last"]);
    expect(first.get()).toBe(env);
    expect(last.get()).toBe(env);
  });

  it("rejects a non-array, an empty enumeration, a bindless entry, and a duplicate", () => {
    const deferred = defineDeferred(() => "value");
    expect(() => {
      bindDeferred({}, deferred as never);
    }).toThrow("takes an array enumerating every deferred value to bind");
    expect(() => {
      bindDeferred({}, []);
    }).toThrow("bindDeferred(env, []) binds nothing");
    expect(() => {
      bindDeferred({}, [deferred, {} as never]);
    }).toThrow("bindDeferred entry at index 1 has no bind(env) method");
    expect(() => {
      bindDeferred({}, [null as never]);
    }).toThrow("bindDeferred entry at index 0 has no bind(env) method");
    expect(() => {
      bindDeferred({}, [deferred, deferred]);
    }).toThrow("bindDeferred entry at index 1 is enumerated twice");
  });

  it("names the failing entry, keeps earlier entries bound, and preserves the cause", () => {
    const env = { bound: true },
      first = defineDeferred((bound) => bound),
      failure = new Error("binding DB is missing"),
      broken = {
        bind: (): void => {
          throw failure;
        },
      },
      never = defineDeferred((bound) => bound);
    let thrown: unknown;
    try {
      bindDeferred(env, [first, broken, never]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain(
      "bindDeferred failed binding the deferred value at index 1: binding DB is missing",
    );
    expect((thrown as Error).cause).toBe(failure);
    expect(first.get()).toBe(env);
    never.bind(env);
    expect(never.get()).toBe(env);
  });

  it("wraps a non-Error failure from a bind method", () => {
    const broken = {
      bind: (): void => {
        const failure: unknown = "missing binding";
        throw failure;
      },
    };
    expect(() => {
      bindDeferred({}, [broken]);
    }).toThrow("bindDeferred failed binding the deferred value at index 0: missing binding");
  });
});

describe("env declaration edges", () => {
  it("treats an empty process env value as unset", () => {
    process.env.KAMSKI_TEST_EMPTY = "";
    try {
      expect(lookupEnv("KAMSKI_TEST_EMPTY", undefined)).toEqual({
        production: false,
        value: undefined,
      });
    } finally {
      delete process.env.KAMSKI_TEST_EMPTY;
    }
  });

  it("rejects defaults that do not satisfy the declared constraints", () => {
    expect(() => envVar.number({ default: 5, max: 3 })).toThrow(
      "env var number default does not satisfy",
    );
    expect(() => envVar.boolean({ default: "yes" as never })).toThrow(
      "env var boolean default must be a boolean",
    );
    expect(() => envVar.url({ default: "ftp://example.com" })).toThrow(
      "env var url default does not satisfy",
    );
    expect(() => envVar.enum(["a"], { default: "b" })).toThrow(
      "env var enum default does not satisfy",
    );
  });
});
