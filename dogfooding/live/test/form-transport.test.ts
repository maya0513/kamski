import { describe, expect, it } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

function nativeForm(body: string): Request {
  return new Request("http://localhost/api/display-name", {
    body,
    headers: {
      accept: "text/html",
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
    },
    method: "POST",
  });
}

describe("display name form transport", () => {
  it("accepts a native form submission and redirects to the board", async () => {
    const app = makeApp();
    const response = await app.dispatch(nativeForm("displayName=Mina+Spotter"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    const cookies = response.headers.getSetCookie().join("\n");
    expect(cookies).toContain("live_board_session=");
    expect(cookies).toContain("kamski_csrf=");
  });

  it("answers a native form failure with an HTML error page", async () => {
    const app = makeApp();
    const response = await app.dispatch(nativeForm("displayName="));
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain("The submission was not accepted.");
    expect(html).not.toContain("live_board_session=");
  });

  it("still answers the fetch transport with JSON", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/display-name", {
      body: { displayName: "Rin" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ displayName: "Rin" });
  });
});
