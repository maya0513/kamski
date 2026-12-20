import { afterEach, describe, expect, it, vi } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("login rate limiting", () => {
  it("answers 429 with Retry-After after five failed attempts for one email", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await call(app, "POST", "/api/login", {
        body: { email: "librarian@library.example", password: "wrong" },
      });
      expect(response.status).toBe(401);
    }
    const blocked = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    const other = await call(app, "POST", "/api/login", {
      body: { email: "mina@library.example", password: "reading-card" },
    });
    expect(other.status).toBe(200);
  });

  it("answers 429 after twenty failed attempts from one ip across emails", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await call(app, "POST", "/api/login", {
        body: { email: `nobody-${attempt}@library.example`, password: "wrong" },
      });
      expect(response.status).toBe(401);
    }
    const blocked = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
    });
    expect(blocked.status).toBe(429);
    const otherIp = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
      clientIp: "203.0.113.99",
    });
    expect(otherIp.status).toBe(200);
  });

  it("frees one failure slot at a time as each failure leaves the window", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_700_000_000_000);
      const app = makeApp(),
        attempt = async (password: string): Promise<Response> =>
          call(app, "POST", "/api/login", {
            body: { email: "librarian@library.example", password },
          });
      expect((await attempt("wrong")).status).toBe(401);
      vi.setSystemTime(1_700_000_000_000 + 14 * 60_000);
      for (let i = 0; i < 4; i += 1) {
        expect((await attempt("wrong")).status).toBe(401);
      }
      expect((await attempt("quiet-stacks")).status).toBe(429);
      vi.setSystemTime(1_700_000_000_000 + 15 * 60_000);
      expect((await attempt("wrong")).status).toBe(401);
      expect((await attempt("quiet-stacks")).status).toBe(429);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the failure window after a successful login", async () => {
    const app = makeApp();
    for (let round = 0; round < 2; round += 1) {
      for (let attempt = 0; attempt < 5 - 1; attempt += 1) {
        const response = await call(app, "POST", "/api/login", {
          body: { email: "librarian@library.example", password: "wrong" },
        });
        expect(response.status).toBe(401);
      }
      const response = await call(app, "POST", "/api/login", {
        body: { email: "librarian@library.example", password: "quiet-stacks" },
      });
      expect(response.status).toBe(200);
    }
  });

  it("logs in with the password from the process env when one is set", async () => {
    vi.stubEnv("DEMO_LIBRARIAN_PASSWORD", "process-override-password");
    const app = makeApp();
    const demo = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
    });
    expect(demo.status).toBe(401);
    const override = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "process-override-password" },
    });
    expect(override.status).toBe(200);
  });
});
