import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("upload through createTestApp", () => {
  it("serves pages, canonical redirects, and the generated client", async () => {
    const app = await createTestApp({ env: { NODE_ENV: "test" } });
    const home = await app.request("/");
    expect(home.status).toBe(200);

    const trailing = await app.request("/login/?next=%2Fposts");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/login?next=%2Fposts");
    const doubled = await app.request("http://localhost//login");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/login");

    const login = await app.request("/login?next=%2Fsubmit");
    expect(login.status).toBe(200);
    expect(await login.text()).toContain("Demo accounts");
    const external = await app.request("/login?next=https%3A%2F%2Fevil.example");
    expect(external.status).toBe(200);

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    await expect(app.client.request("GET /api/me")).rejects.toThrow(
      "api request failed with status 401",
    );
  });
});
