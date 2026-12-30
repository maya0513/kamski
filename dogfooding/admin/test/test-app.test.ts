import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

const withoutNonce = (html: string): string => html.replaceAll(/nonce="[^"]+"/gu, 'nonce=""');

describe("createTestApp", () => {
  it("serves pages, static files, and the generated client through one dispatch", async () => {
    const app = await createTestApp({ clientIp: "203.0.113.10", env: { NODE_ENV: "test" } });
    expect(app.clientEnv).toEqual({ APP_ENV: "development" });
    expect(app.ctx.env.APP_ENV).toBe("development");

    const loginPage = await app.request("/login");
    expect(loginPage.status).toBe(200);
    const loginHtml = await loginPage.text();
    expect(loginHtml).toContain('>{"APP_ENV":"development"}</script>');
    expect(loginHtml).toContain('data-app-env="development"');

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    expect(stylesheet.headers.get("content-type")).toContain("text/css");

    await expect(app.client.request("GET /api/me")).rejects.toThrow(
      "api request failed with status 401",
    );

    const login = await app.client.request("POST /api/login", {
      body: { email: "admin@console.example", password: "harbor-light" },
    });
    expect(app.cookieValue("__Host-admin_console_session")).toBeDefined();

    const me = await app.client.request("GET /api/me");
    expect(me.body).toMatchObject({ id: "u-admin", role: "admin" });
    await app.drainAfter();
  });

  it("isolates the page cache per instance and honors the injected clock", async () => {
    let now = 1_000_000;
    const first = await createTestApp({ env: { NODE_ENV: "test" }, now: () => now });
    const firstStatus = withoutNonce(await (await first.request("/status")).text());
    const cachedStatus = withoutNonce(await (await first.request("/status")).text());
    expect(cachedStatus).toBe(firstStatus);

    now += 301_000;
    const expiredStatus = withoutNonce(await (await first.request("/status")).text());
    expect(expiredStatus).not.toBe(firstStatus);

    const second = await createTestApp({ env: { NODE_ENV: "test" }, now: () => now });
    const secondStatus = withoutNonce(await (await second.request("/status")).text());
    expect(secondStatus).not.toBe(expiredStatus);
    expect(second.ctx).not.toBe(first.ctx);
  });
});
