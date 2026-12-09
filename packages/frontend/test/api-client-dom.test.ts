// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  clearCsrfToken,
  createApiClient,
  readCsrfToken,
  type ApiFetch,
  type ApiRequestInput,
  type ApiRouteData,
} from "../src/client/api-client.ts";

const routes: ApiRouteData[] = [
  { key: "POST /api/echo", method: "POST", path: "/api/echo" },
  { key: "POST /api/logout", method: "POST", path: "/api/logout" },
];

interface Captured {
  url: string;
  init: RequestInit;
}

interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
}

function makeClient(options?: {
  csrfCookieName?: string;
  fetch?: ApiFetch;
  headers?: Record<string, string>;
}): { client: LooseClient; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchStub: ApiFetch =
    options?.fetch ??
    (async (url, init) => {
      calls.push({ init, url });
      await Promise.resolve();
      return Response.json({}, { status: 200 });
    });
  const client: unknown = createApiClient(routes, { ...options, fetch: fetchStub });
  return { calls, client: client as LooseClient };
}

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
    const { client, calls } = makeClient();
    await client.request("POST /api/logout");
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "token-9" });
  });

  it("re-reads the cookie on each request, following login and logout", async () => {
    const { client, calls } = makeClient();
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
    const { client, calls } = makeClient({ headers: { "x-csrf-token": "explicit" } });
    await client.request("POST /api/echo", { body: {} });
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "explicit" });
  });

  it("reads the configured cookie name", async () => {
    document.cookie = "app_csrf=custom-tok; Path=/";
    const { client, calls } = makeClient({ csrfCookieName: "app_csrf" });
    await client.request("POST /api/echo", { body: {} });
    expect(calls[0]?.init.headers).toMatchObject({ "x-csrf-token": "custom-tok" });
  });
});
