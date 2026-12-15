import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import {
  defineDeferred,
  defineDeferredSessionManager,
  defineDeferredSessionStore,
  defineSecret,
  lookupEnv,
  resolvePreviousSecrets,
  resolveSecret,
} from "../src/index.ts";

interface Data {
  userId: string;
}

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
    deferred.bind({ GREETING: "hi" });
    deferred.bind({ GREETING: "again" });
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

describe("defineDeferredSessionManager", () => {
  const secret = defineSecret({
    developmentDefault: DEV_SECRET,
    name: "SESSION_SECRET",
    previousName: "SESSION_SECRET_PREVIOUS",
  });

  it("declares requirements before binding and serves sessions after", async () => {
    const deferred = defineDeferredSessionManager<Data>({
      secret,
      store: createMemorySessionStore<Data>(),
    });
    const requirement = deferred.sessions.sessionRequirement();
    expect(requirement.name).toBe("session");
    deferred.bind(undefined);
    const { session, setCookie } = await deferred.sessions.createSession({ userId: "7" });
    const request = new Request("http://localhost/", {
      headers: { cookie: setCookie.slice(0, setCookie.indexOf(";")) },
    });
    await expect(deferred.sessions.readSession(request)).resolves.toEqual(session);
    await expect(deferred.sessions.requireSession(request, "/login")).resolves.toEqual({
      ok: true,
      session,
    });
    await expect(
      deferred.sessions.requireSession(new Request("http://localhost/account?tab=1"), "/login"),
    ).resolves.toEqual({ ok: false, redirectTo: "/login?next=%2Faccount%3Ftab%3D1" });
    await expect(
      deferred.sessions.requireSession(
        new Request("http://localhost/account"),
        "https://idp.example/login",
      ),
    ).resolves.toEqual({ ok: false, redirectTo: "https://idp.example/login" });
    const resolved = await requirement.resolve(request, null, []);
    expect(resolved.ok).toBe(true);
  });

  it("binds the store and secret from the environment and fails at bind time", async () => {
    let boundEnv: unknown;
    const deferred = defineDeferredSessionManager<Data>({
      secret,
      store: (env) => {
        boundEnv = env;
        return createMemorySessionStore<Data>();
      },
    });
    expect(() => {
      deferred.bind({});
    }).toThrow("SESSION_SECRET must be set in production");
    deferred.bind({ SESSION_SECRET: DEV_SECRET });
    expect(boundEnv).toEqual({ SESSION_SECRET: DEV_SECRET });
    const { setCookie } = await deferred.sessions.createSession({ userId: "1" });
    expect(setCookie).toContain("kamski_session=");
  });

  it("delegates the remaining manager surface", async () => {
    const deferred = defineDeferredSessionManager<Data>({
      csrfCookieName: "csrf",
      secret,
      store: createMemorySessionStore<Data>(),
    });
    const sessionRequirement = deferred.sessions.sessionRequirement();
    const csrf = deferred.sessions.csrfRequirement(sessionRequirement);
    expect(csrf.name).toBe("csrf");
    expect(csrf.dependsOn).toEqual([sessionRequirement]);
    const { session, setCookie } = await deferred.sessions.createSession({ userId: "7" });
    const pair = setCookie.slice(0, setCookie.indexOf(";"));
    const request = new Request("http://localhost/", { headers: { cookie: pair } });
    await deferred.sessions.updateSession(session.id, { userId: "8" });
    await expect(deferred.sessions.readSession(request)).resolves.toMatchObject({
      data: { userId: "8" },
    });
    const sessionResult = await sessionRequirement.resolve(request, null, []);
    expect(sessionResult.ok).toBe(true);
    const deps = sessionResult.ok ? [sessionResult.value] : [];
    const csrfToken = await deferred.sessions.issueCsrfToken(session.id);
    const csrfResult = await csrf.resolve(
      new Request("http://localhost/", {
        headers: { cookie: pair, "x-csrf-token": csrfToken },
      }),
      null,
      deps,
    );
    expect(csrfResult).toEqual({ ok: true, value: true });
    const rotated = await deferred.sessions.rotateSession(request, { userId: "8" });
    expect(rotated.session.id).not.toBe(session.id);
    const token = await deferred.sessions.issueCsrfToken(rotated.session.id);
    expect(token).toBeTruthy();
    const destroyed = await deferred.sessions.destroySession(request);
    expect(destroyed.setCookie).toContain("Max-Age=0");
    const destroyedById = await deferred.sessions.destroySessionById(rotated.session.id);
    expect(destroyedById.setCookie).toContain("Max-Age=0");
  });
});

describe("defineDeferredSessionStore", () => {
  it("binds the store from the environment and delegates every method", async () => {
    const inner = createMemorySessionStore<Data>();
    const deferred = defineDeferredSessionStore<Data>((env) => {
      if ((env as { DB?: unknown } | undefined)?.DB === undefined) {
        throw new Error("DB binding is required");
      }
      return inner;
    });
    expect(() => {
      deferred.bind({});
    }).toThrow("DB binding is required");
    deferred.bind({ DB: {} });
    await deferred.store.set("a", { userId: "1" }, { ttlSeconds: 60 });
    await expect(deferred.store.get("a")).resolves.toMatchObject({ data: { userId: "1" } });
    await expect(
      deferred.store.updateIfPresent?.("a", { userId: "2" }, { ttlSeconds: 60 }),
    ).resolves.toBe(true);
    const update = deferred.store.updateIfPresent;
    delete inner.updateIfPresent;
    await expect(update?.("a", { userId: "3" }, { ttlSeconds: 60 })).resolves.toBe(false);
    await deferred.store.delete("a");
    await expect(deferred.store.get("a")).resolves.toBeUndefined();
  });

  it("reports updateIfPresent only when the bound store provides it", async () => {
    const plain: SessionStore<Data> = {
      delete: async (): Promise<void> => {},
      get: async () => undefined,
      set: async (): Promise<void> => {},
    };
    const deferred = defineDeferredSessionStore<Data>(() => plain);
    deferred.bind(undefined);
    expect(deferred.store.updateIfPresent).toBeUndefined();
    await expect(deferred.store.get("x")).resolves.toBeUndefined();
  });
});
