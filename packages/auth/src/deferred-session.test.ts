import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { defineSecret } from "@kamski-js/backend";
import { defineDeferredSessionManager, defineDeferredSessionStore } from "./index.ts";

const DEV_SECRET = "d".repeat(40);

interface Data {
  userId: string;
}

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
  it("forwards the ctx to a versioned deferred manager", async () => {
    interface VersionedData {
      userId: string;
      version: number;
    }
    const deferred = defineDeferredSessionManager<VersionedData, { currentVersion: number }>({
      secret,
      store: createMemorySessionStore<VersionedData>(),
      version: {
        current: async (_data, ctx) => ctx.currentVersion,
        of: (data) => data.version,
      },
    });
    deferred.bind(undefined);
    const { setCookie } = await deferred.sessions.createSession({ userId: "7", version: 1 });
    const request = new Request("http://localhost/", {
      headers: { cookie: setCookie.slice(0, setCookie.indexOf(";")) },
    });
    await expect(
      deferred.sessions.readSession(request, { currentVersion: 1 }),
    ).resolves.toMatchObject({ data: { userId: "7", version: 1 } });
    const guard = await deferred.sessions.requireSession(request, { currentVersion: 1 }, "/login");
    expect(guard.ok).toBe(true);
    await expect(deferred.sessions.readSession(request, { currentVersion: 2 })).resolves.toBeNull();
  });
});

describe("defineDeferredSessionStore", () => {
  it("binds the store from the environment and delegates every method", async () => {
    const inner = createMemorySessionStore<Data>();
    const deferred = defineDeferredSessionStore<Data>(
      (env) => {
        if ((env as { DB?: unknown } | undefined)?.DB === undefined) {
          throw new Error("DB binding is required");
        }
        return inner;
      },
      { scope: "process" },
    );
    deferred.bind(undefined);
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
      scope: "process",
      delete: async (): Promise<void> => {},
      get: async () => undefined,
      set: async (): Promise<void> => {},
    };
    const deferred = defineDeferredSessionStore<Data>(() => plain, { scope: "process" });
    deferred.bind(undefined);
    expect(deferred.store.updateIfPresent).toBeUndefined();
    await expect(deferred.store.get("x")).resolves.toBeUndefined();
  });
});
