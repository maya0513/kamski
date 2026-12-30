import { describe, expect, it, vi } from "vite-plus/test";
import {
  assertHealthDeclaration,
  assertLifecycle,
  defineHealth,
  defineLifecycle,
  healthResponse,
  runHealth,
} from "./lifecycle.ts";

describe("defineLifecycle", () => {
  it("defaults to both signals and a ten second drain", () => {
    const lifecycle = defineLifecycle();
    expect(lifecycle.drainTimeoutMs).toBe(10_000);
    expect(lifecycle.signals).toEqual(["SIGTERM", "SIGINT"]);
    expect(lifecycle.shuttingDown).toBe(false);
    lifecycle.beginShutdown();
    expect(lifecycle.shuttingDown).toBe(true);
  });

  it("runs the shutdown hook once", async () => {
    const onShutdown = vi.fn(async () => {});
    const lifecycle = defineLifecycle({ drainTimeoutMs: 250, onShutdown, signals: false });
    expect(lifecycle.signals).toBe(false);
    await Promise.all([lifecycle.runShutdownHooks(), lifecycle.runShutdownHooks()]);
    expect(onShutdown).toHaveBeenCalledTimes(1);
    expect(lifecycle.shuttingDown).toBe(true);
    const bare = defineLifecycle({ signals: ["SIGTERM"] });
    await bare.runShutdownHooks();
    expect(bare.signals).toEqual(["SIGTERM"]);
  });

  it("rejects invalid declarations", () => {
    expect(() => defineLifecycle({ drainTimeoutMs: 0 })).toThrow("positive integer");
    expect(() => defineLifecycle({ drainTimeoutMs: 1.5 })).toThrow("positive integer");
    expect(() => defineLifecycle({ onShutdown: "x" as never })).toThrow(
      "onShutdown must be a function",
    );
    expect(() => defineLifecycle({ signals: "SIGTERM" as never })).toThrow(
      "signals must be an array or false",
    );
    expect(() => defineLifecycle({ signals: ["SIGHUP" as never] })).toThrow(
      "must name SIGTERM or SIGINT",
    );
    expect(() => defineLifecycle({ signals: ["SIGTERM", "SIGTERM"] })).toThrow(
      "must not repeat a signal",
    );
  });

  it("asserts lifecycle values", () => {
    const lifecycle = defineLifecycle();
    expect(assertLifecycle(lifecycle)).toBe(lifecycle);
    expect(() => assertLifecycle(null)).toThrow("defineLifecycle");
    expect(() => assertLifecycle({})).toThrow("defineLifecycle");
    expect(() =>
      assertLifecycle({
        beginShutdown: () => {},
        drainTimeoutMs: 1,
        runShutdownHooks: async () => {},
        shuttingDown: "no",
      }),
    ).toThrow("defineLifecycle");
  });
});

describe("defineHealth and runHealth", () => {
  it("answers liveness without running checks", async () => {
    const check = vi.fn(() => false),
      health = defineHealth({ checks: { db: check } });
    expect(health.livenessPath).toBe("/healthz");
    expect(health.readinessPath).toBe("/readyz");
    expect(health.timeoutMs).toBe(5000);
    await expect(runHealth(health, "liveness", null)).resolves.toEqual({
      body: { checks: {}, status: "ok" },
      status: 200,
    });
    expect(check).not.toHaveBeenCalled();
  });

  it("runs readiness checks with the ctx", async () => {
    const health = defineHealth<{ ready: boolean }>({
      checks: {
        cache: () => ({ detail: "warm", ok: true }),
        queue: () => ({ ok: true }),
        db: (ctx) => ctx.ready,
      },
    });
    await expect(runHealth(health, "readiness", { ready: true })).resolves.toEqual({
      body: {
        checks: { cache: { detail: "warm", ok: true }, db: { ok: true }, queue: { ok: true } },
        status: "ok",
      },
      status: 200,
    });
    const failing = await runHealth(health, "readiness", { ready: false });
    expect(failing.status).toBe(503);
    expect(failing.body.status).toBe("error");
  });

  it("reports failed, invalid, and timed out checks without messages", async () => {
    const health = defineHealth({
      checks: {
        broken: () => {
          throw new Error("secret detail");
        },
        invalid: () => "yes" as never,
        plain: () => {
          const failure: unknown = "plain";
          throw failure;
        },
        slow: async () => {
          await new Promise((resolvePromise) => {
            setTimeout(resolvePromise, 50);
          });
          return true;
        },
      },
      timeoutMs: 5,
    });
    const outcome = await runHealth(health, "readiness", null);
    expect(outcome.status).toBe(503);
    expect(outcome.body.checks.broken).toEqual({ detail: "Error", ok: false });
    expect(outcome.body.checks.invalid).toEqual({
      detail: "check returned an invalid result",
      ok: false,
    });
    expect(outcome.body.checks.plain).toEqual({ detail: "check failed", ok: false });
    expect(outcome.body.checks.slow).toEqual({ detail: "timed out", ok: false });
  });

  it("fails readiness while shutting down and keeps liveness up", async () => {
    const lifecycle = defineLifecycle(),
      health = defineHealth({ checks: { db: () => true }, lifecycle });
    expect(lifecycle.healthPaths).toEqual(new Set(["/healthz", "/readyz"]));
    lifecycle.beginShutdown();
    const readiness = await runHealth(health, "readiness", null);
    expect(readiness.status).toBe(503);
    expect(readiness.body.checks.shutdown).toEqual({ detail: "shutting down", ok: false });
    await expect(runHealth(health, "liveness", null)).resolves.toMatchObject({ status: 200 });
  });

  it("rejects invalid declarations", () => {
    expect(() => defineHealth({ livenessPath: "healthz" })).toThrow("absolute path");
    expect(() => defineHealth({ livenessPath: "/" })).toThrow("absolute path");
    expect(() => defineHealth({ readinessPath: "/readyz?x=1" })).toThrow("absolute path");
    expect(() => defineHealth({ readinessPath: "/readyz#x" })).toThrow("absolute path");
    expect(() => defineHealth({ readinessPath: "//readyz" })).toThrow("absolute path");
    expect(() => defineHealth({ livenessPath: "/same", readinessPath: "/same" })).toThrow(
      "must differ",
    );
    expect(() => defineHealth({ livenessPath: "/live/" })).toThrow("trailing slash");
    expect(() => defineHealth({ livenessPath: "/live//z" })).toThrow("consecutive slashes");
    expect(() => defineHealth({ timeoutMs: 0 })).toThrow("1 to 60000");
    expect(() => defineHealth({ timeoutMs: 60_001 })).toThrow("1 to 60000");
    expect(() => defineHealth({ checks: [] as never })).toThrow("checks must be an object");
    expect(() => defineHealth({ checks: { shutdown: () => true } })).toThrow("reserved");
    expect(() => defineHealth({ checks: { "": () => true } })).toThrow("must be a function");
    expect(() => defineHealth({ checks: { db: true as never } })).toThrow("must be a function");
    expect(() => defineHealth({ lifecycle: {} as never })).toThrow("defineLifecycle");
    const health = defineHealth({ livenessPath: "/live", readinessPath: "/ready" });
    expect(health.livenessPath).toBe("/live");
  });

  it("asserts health declarations", () => {
    const health = defineHealth();
    expect(assertHealthDeclaration(health)).toBe(health);
    expect(() => assertHealthDeclaration(null)).toThrow("defineHealth");
    expect(() => assertHealthDeclaration({})).toThrow("defineHealth");
    expect(() =>
      assertHealthDeclaration({
        checks: {},
        lifecycle: {},
        livenessPath: "/healthz",
        readinessPath: "/readyz",
        timeoutMs: 1,
      }),
    ).toThrow("defineHealth");
  });
});

describe("healthResponse", () => {
  it("answers only the declared paths and methods", async () => {
    const health = defineHealth({ checks: { db: () => true } }),
      ctx = vi.fn(() => null);
    await expect(
      healthResponse(health, new Request("http://localhost/other"), ctx),
    ).resolves.toBeNull();
    expect(ctx).not.toHaveBeenCalled();
    const live = await healthResponse(health, new Request("http://localhost/healthz"), ctx);
    expect(live?.status).toBe(200);
    await expect(live?.json()).resolves.toEqual({ checks: {}, status: "ok" });
    const ready = await healthResponse(
      health,
      new Request("http://localhost/readyz", { method: "HEAD" }),
      ctx,
    );
    expect(ready?.status).toBe(200);
    expect(ready?.headers.get("cache-control")).toBe("no-store");
    await expect(ready?.text()).resolves.toBe("");
    const variant = await healthResponse(
      health,
      new Request("http://localhost//healthz/?probe=1"),
      ctx,
    );
    expect(variant?.status).toBe(308);
    expect(variant?.headers.get("location")).toBe("/healthz?probe=1");
    const posted = await healthResponse(
      health,
      new Request("http://localhost/readyz", { method: "POST" }),
      ctx,
    );
    expect(posted?.status).toBe(405);
    expect(posted?.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("health edges", () => {
  it("rejects control characters in health paths", () => {
    expect(() => defineHealth({ livenessPath: "/health\u0001z" })).toThrow(
      "health livenessPath must be an absolute path",
    );
  });

  it("returns null for a request whose url does not parse", async () => {
    const health = defineHealth();
    const request = { method: "GET", url: "not a url" } as Request;
    await expect(healthResponse(health, request, null)).resolves.toBeNull();
  });
});

describe("health root path", () => {
  it("returns null for the root path", async () => {
    const health = defineHealth();
    await expect(
      healthResponse(health, new Request("http://localhost/"), null),
    ).resolves.toBeNull();
  });
});
