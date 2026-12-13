// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { mirrorCsrfCookie, type TestFetch } from "../src/testing.ts";

function responding(cookies: readonly string[]): TestFetch {
  return async (): Promise<Response> => {
    await Promise.resolve();
    const response = new Response("ok");
    for (const cookie of cookies) {
      response.headers.append("set-cookie", cookie);
    }
    return response;
  };
}

describe("mirrorCsrfCookie in a document", () => {
  it("mirrors the csrf cookie into document.cookie and leaves other cookies out", async () => {
    const fetchFn = mirrorCsrfCookie(
      responding(["kamski_csrf=token-1; Path=/; Secure; SameSite=Lax", "session=hidden; Path=/"]),
    );
    const response = await fetchFn("http://localhost/api/login", { method: "POST" });
    expect(response.status).toBe(200);
    expect(document.cookie).toContain("kamski_csrf=token-1");
    expect(document.cookie).not.toContain("session=hidden");
  });

  it("keeps Secure on a __Host- csrf cookie so the prefix stays valid", async () => {
    const fetchFn = mirrorCsrfCookie(
      responding(["__Host-kamski_csrf=token-host; Path=/; Secure; SameSite=Strict"]),
      { csrfCookieName: "__Host-kamski_csrf" },
    );
    await fetchFn("http://localhost/api/login", { method: "POST" });
    expect(document.cookie).toContain("__Host-kamski_csrf=token-host");
  });

  it("keeps Secure on a __Secure- csrf cookie so the prefix stays valid", async () => {
    const fetchFn = mirrorCsrfCookie(
      responding(["__Secure-kamski_csrf=token-secure; Path=/; Secure; SameSite=Lax"]),
      { csrfCookieName: "__Secure-kamski_csrf" },
    );
    await fetchFn("http://localhost/api/login", { method: "POST" });
    expect(document.cookie).toContain("__Secure-kamski_csrf=token-secure");
  });

  it("mirrors a bare csrf cookie without attributes", async () => {
    const fetchFn = mirrorCsrfCookie(responding(["kamski_csrf=token-2"]), {});
    await fetchFn("http://localhost/api/login");
    expect(document.cookie).toContain("kamski_csrf=token-2");
  });

  it("honors a custom cookie name", async () => {
    const fetchFn = mirrorCsrfCookie(
      responding(["my_csrf=token-3; Path=/", "kamski_csrf=token-other; Path=/"]),
      { csrfCookieName: "my_csrf" },
    );
    await fetchFn("http://localhost/api/login");
    expect(document.cookie).toContain("my_csrf=token-3");
    expect(document.cookie).not.toContain("kamski_csrf=token-other");
  });

  it("parses a combined set-cookie header when getSetCookie is empty", async () => {
    const fetchFn = mirrorCsrfCookie(async () => {
      await Promise.resolve();
      return {
        headers: {
          get: () => "session=hidden; Path=/; Secure, kamski_csrf=token-combined; Path=/; Secure",
          getSetCookie: () => [],
        },
      } as unknown as Response;
    });
    await fetchFn("http://localhost/api/login");
    expect(document.cookie).toContain("kamski_csrf=token-combined");
  });

  it("leaves document.cookie alone when the response sets no cookies", async () => {
    document.cookie = "kamski_csrf=token-keep; Path=/";
    const fetchFn = mirrorCsrfCookie(responding([]));
    await fetchFn("http://localhost/api/health");
    expect(document.cookie).toContain("kamski_csrf=token-keep");
  });
});
