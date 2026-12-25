import { describe, expect, it } from "vite-plus/test";
import {
  defineDeferred,
  defineSecret,
  lookupEnv,
  resolvePreviousSecrets,
  resolveSecret,
} from "./index.ts";

const DEV_SECRET = "development-secret-for-tests-0123456789";

describe("defineSecret and secret resolution", () => {
  it("freezes a valid declaration", () => {
    const spec = defineSecret({
      developmentDefault: DEV_SECRET,
      name: "SESSION_SECRET",
      previousName: "SESSION_SECRET_PREVIOUS",
    });
    expect(Object.isFrozen(spec)).toBe(true);
    expect(spec.name).toBe("SESSION_SECRET");
  });

  it("rejects invalid declarations", () => {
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

  it("uses the development default outside production and requires the value in production", () => {
    const spec = defineSecret({ developmentDefault: DEV_SECRET, name: "SESSION_SECRET" });
    expect(resolveSecret(spec, undefined)).toBe(DEV_SECRET);
    expect(() => resolveSecret(spec, {})).toThrow("SESSION_SECRET must be set in production");
    expect(() => resolveSecret(spec, { SESSION_SECRET: "short" })).toThrow(
      "SESSION_SECRET must be at least 32 bytes",
    );
    expect(resolveSecret(spec, { SESSION_SECRET: DEV_SECRET })).toBe(DEV_SECRET);
  });

  it("resolves the previous secret when one is declared", () => {
    const spec = defineSecret({
      developmentDefault: DEV_SECRET,
      name: "SESSION_SECRET",
      previousName: "SESSION_SECRET_PREVIOUS",
    });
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

  it("looks values up in a bound environment as production", () => {
    expect(lookupEnv("MISSING", {})).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", { A: "1", B: 2 })).toEqual({ production: true, value: "1" });
    expect(lookupEnv("B", { B: 2 })).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", null)).toEqual({ production: true, value: undefined });
    expect(lookupEnv("A", { A: "" })).toEqual({ production: true, value: undefined });
    const looked = lookupEnv("KAMSKI_TEST_MISSING_ENV", undefined);
    expect(looked.value).toBeUndefined();
    expect(looked.production).toBe(process.env.NODE_ENV === "production");
  });
});

describe("defineDeferred", () => {
  it("initializes once from the bound environment", () => {
    let calls = 0;
    const deferred = defineDeferred<{ greeting: string }>((env) => {
      calls += 1;
      return { greeting: (env as { GREETING?: string } | undefined)?.GREETING ?? "hello" };
    });
    const env = { GREETING: "hi" };
    deferred.bind(env);
    deferred.bind(env);
    expect(() => {
      deferred.bind({ GREETING: "again" });
    }).toThrow("different environment object");
    expect(deferred.get()).toEqual({ greeting: "hi" });
    expect(calls).toBe(1);
  });

  it("initializes from no environment on first use and retries after a failure", () => {
    let calls = 0;
    const deferred = defineDeferred<string>((env) => {
      calls += 1;
      if (env === undefined && calls === 1) {
        throw new Error("not ready");
      }
      return env === undefined ? "local" : "bound";
    });
    expect(() => deferred.get()).toThrow("not ready");
    expect(deferred.get()).toBe("local");
    expect(deferred.get()).toBe("local");
    expect(calls).toBe(2);
  });
});
