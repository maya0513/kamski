// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  clearCsrfToken,
  createApiClient,
  readCsrfToken,
  type ApiRouteData,
} from "./client/api-client.ts";
import { makeCapturedClient as makeClient, makeCapturedClient } from "./api-client.test-helpers.ts";

const routes: ApiRouteData[] = [
  { key: "POST /api/echo", method: "POST", path: "/api/echo" },
  { key: "POST /api/logout", method: "POST", path: "/api/logout" },
];

function clearCookies(): void {
  for (const part of document.cookie.split(";")) {
    const name = part.slice(0, part.indexOf("=")).trim();
    if (name !== "") {
      document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
  }
}

afterEach(() => {
  clearCookies();
});

describe("readCsrfToken", () => {
  it("returns null when the cookie is absent", () => {
    expect(readCsrfToken()).toBeNull();
  });

  it("reads the token from the default cookie name", () => {
    document.cookie = "kamski_csrf=token-123; Path=/";
    expect(readCsrfToken()).toBe("token-123");
  });

  it("finds the token among other cookies", () => {
    document.cookie = "other=zzz; Path=/";
    document.cookie = "kamski_csrf=abc; Path=/";
    document.cookie = "later=yyy; Path=/";
    expect(readCsrfToken()).toBe("abc");
  });

  it("reads a custom cookie name and treats an empty value as absent", () => {
    document.cookie = "app_csrf=; Path=/";
    expect(readCsrfToken("app_csrf")).toBeNull();
    document.cookie = "app_csrf=tok; Path=/";
    expect(readCsrfToken("app_csrf")).toBe("tok");
    expect(readCsrfToken()).toBeNull();
  });
});

describe("clearCsrfToken", () => {
  it("clears the token stored under the default cookie name", () => {
    document.cookie = "kamski_csrf=token-123; Path=/";
    clearCsrfToken();
    expect(readCsrfToken()).toBeNull();
  });

  it("clears only the named cookie when a custom name is given", () => {
    document.cookie = "kamski_csrf=default-tok; Path=/";
    document.cookie = "app_csrf=custom-tok; Path=/";
    clearCsrfToken("app_csrf");
    expect(readCsrfToken("app_csrf")).toBeNull();
    expect(readCsrfToken()).toBe("default-tok");
  });

  it("clears a __Host- cookie with the Secure attribute its prefix requires", () => {
    document.cookie = "__Host-kamski_csrf=tok; Path=/; Secure";
    expect(readCsrfToken("__Host-kamski_csrf")).toBe("tok");
    clearCsrfToken("__Host-kamski_csrf");
    expect(readCsrfToken("__Host-kamski_csrf")).toBeNull();
  });

  it("leaves other cookies in place", () => {
    document.cookie = "other=zzz; Path=/";
    document.cookie = "kamski_csrf=abc; Path=/";
    clearCsrfToken();
    expect(document.cookie).toContain("other=zzz");
    expect(readCsrfToken()).toBeNull();
  });
});

describe("the client's CSRF header", () => {
  it("attaches the token from the cookie to every request", async () => {
    document.cookie = "kamski_csrf=token-9; Path=/";
    const { client, calls } = makeClient(routes);
    await client.request("POST /api/logout");
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "token-9" });
  });

  it("re-reads the cookie on each request, following login and logout", async () => {
    const { client, calls } = makeClient(routes);
    await client.request("POST /api/echo", { body: {} });
    expect(calls[0]?.init.headers).not.toHaveProperty("x-csrf-token");
    document.cookie = "kamski_csrf=after-login; Path=/";
    await client.request("POST /api/echo", { body: {} });
    expect(calls[1]?.init.headers).toMatchObject({ "x-csrf-token": "after-login" });
    document.cookie = "kamski_csrf=; Max-Age=0; Path=/";
    await client.request("POST /api/echo", { body: {} });
    expect(calls[2]?.init.headers).not.toHaveProperty("x-csrf-token");
  });

  it("keeps an explicitly configured header instead of the cookie value", async () => {
    document.cookie = "kamski_csrf=from-cookie; Path=/";
    const { client, calls } = makeClient(routes, { headers: { "x-csrf-token": "explicit" } });
    await client.request("POST /api/echo", { body: {} });
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "explicit" });
  });

  it("reads the configured cookie name", async () => {
    document.cookie = "app_csrf=custom-tok; Path=/";
    const { client, calls } = makeClient(routes, { csrfCookieName: "app_csrf" });
    await client.request("POST /api/echo", { body: {} });
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "custom-tok" });
  });
});

describe("validation messages follow the document language", () => {
  it("localizes issues with the page locale from the document", async () => {
    const { isValidationError } = await import("./client/api-client.ts");
    document.documentElement.lang = "ja";
    try {
      const { client } = makeClient(routes, {
        fetch: async () =>
          Response.json(
            {
              error: "validation_failed",
              issues: [
                {
                  code: "required",
                  message: "name is required",
                  params: { field: "name" },
                  path: ["body", "name"],
                },
              ],
            },
            { status: 400 },
          ),
        validationMessages: {
          defaultLocale: "en",
          messages: { ja: { required: "{field} は必須です" } },
        },
      });
      const error: unknown = await client.request("POST /api/echo", { body: {} }).then(
        () => null,
        (error_: unknown) => error_,
      );
      expect(isValidationError(error)).toBe(true);
      expect(isValidationError(error) ? error.issues[0]?.message : "").toBe("name は必須です");
    } finally {
      document.documentElement.lang = "";
    }
  });
});

const corsRoutes: ApiRouteData[] = [
  {
    cors: { credentials: true },
    key: "GET /api/me",
    method: "GET",
    path: "/api/me",
  },
  {
    cors: { credentials: false },
    key: "GET /api/products",
    method: "GET",
    path: "/api/products",
  },
  { key: "GET /api/plain", method: "GET", path: "/api/plain" },
  {
    cors: { credentials: true },
    key: "GET /api/events",
    method: "GET",
    path: "/api/events",
    sse: true,
  },
];

describe("api client cors", () => {
  it("sends credentials cross-origin only as the declaration names", async () => {
    document.cookie = "kamski_csrf=token-1; Path=/";
    const { calls, client } = makeCapturedClient(corsRoutes, {
      baseUrl: "https://api.example.com",
    });
    await client.request("GET /api/me");
    await client.request("GET /api/products");
    await client.request("GET /api/plain");
    expect(calls[0]?.init.credentials).toBe("include");
    expect(calls[1]?.init.credentials).toBe("omit");
    expect(calls[2]?.init.credentials).toBeUndefined();
    for (const call of calls) {
      expect(call.init.headers).not.toHaveProperty("x-csrf-token");
    }
  });

  it("leaves same-origin credentials and the CSRF header alone", async () => {
    document.cookie = "kamski_csrf=token-2; Path=/";
    const { calls, client } = makeCapturedClient(corsRoutes);
    await client.request("GET /api/products");
    expect(calls[0]?.init.credentials).toBeUndefined();
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "token-2" });
  });

  it("opens credentialed cross-origin event streams with credentials", () => {
    const opened: { init: { withCredentials: boolean } | undefined; url: string }[] = [];
    const client = createApiClient(corsRoutes, {
      baseUrl: "https://api.example.com",
      eventSource: (url, init) => {
        opened.push({ init, url });
        return {
          addEventListener: () => undefined,
          close: () => undefined,
          removeEventListener: () => undefined,
        };
      },
    }) as unknown as {
      subscribe(key: string, handlers: Record<string, unknown>): { close(): void };
    };
    client.subscribe("GET /api/events", {}).close();
    expect(opened).toEqual([
      { init: { withCredentials: true }, url: "https://api.example.com/api/events" },
    ]);
  });
});
