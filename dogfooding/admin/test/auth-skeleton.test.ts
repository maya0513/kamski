import { describe, expect, it } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

describe("oauth skeleton", () => {
  it("redirects to the provider and signs in on callback", async () => {
    const app = makeApp();
    const start = await app.dispatch(
      new Request("http://localhost/api/auth/oauth?returnTo=/admin"),
    );
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get("location") as string);
    expect(location.origin).toBe("https://provider.example");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    const state = location.searchParams.get("state") as string,
      cookie = (start.headers.getSetCookie()[0] as string).split(";")[0] as string;
    const callback = await app.dispatch(
      new Request(`http://localhost/api/auth/oauth/callback?code=demo-admin&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/admin");
    expect(callback.headers.getSetCookie().length).toBeGreaterThanOrEqual(2);
  });

  it("rejects a bad provider code", async () => {
    const app = makeApp();
    const start = await app.dispatch(new Request("http://localhost/api/auth/oauth"));
    const state = new URL(start.headers.get("location") as string).searchParams.get(
        "state",
      ) as string,
      cookie = (start.headers.getSetCookie()[0] as string).split(";")[0] as string;
    const callback = await app.dispatch(
      new Request(`http://localhost/api/auth/oauth/callback?code=nope&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(callback.headers.get("location")).toContain("error=oauth_failed");
  });
});

describe("passkey skeleton", () => {
  it("issues authentication options and protects registration", async () => {
    const app = makeApp();
    const options = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: {},
    });
    expect(options.status).toBe(200);
    const body = (await options.json()) as { challenge: string; rpId: string };
    expect(body.rpId).toBe("admin-console.example");
    expect(body.challenge.length).toBeGreaterThan(20);
    const register = await call(app, "POST", "/api/auth/passkey/register/options", {
      body: {},
    });
    expect(register.status).toBe(401);
  });
});
