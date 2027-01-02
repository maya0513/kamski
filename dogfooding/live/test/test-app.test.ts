import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("live through createTestApp", () => {
  it("serves the board, canonical redirects, and a native form post", async () => {
    const app = await createTestApp({
      env: { BOARD_MAX_EVENTS: "3", BOARD_SHOW_RECONNECT: "false", NODE_ENV: "test" },
    });
    expect(app.clientEnv).toEqual({ BOARD_MAX_EVENTS: 3, BOARD_SHOW_RECONNECT: false });
    expect(app.ctx.env.BOARD_MAX_EVENTS).toBe(3);
    const board = await app.request("/");
    expect(board.status).toBe(200);
    const boardHtml = await board.text();
    expect(boardHtml).toContain("displayName");
    expect(boardHtml).toContain("latest 3");
    expect(boardHtml).not.toContain("Reconnect from the last event");

    const trailing = await app.request("/channels/?from=nav");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/channels?from=nav");
    const doubled = await app.request("http://localhost//channels");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/channels");
    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);

    const posted = await app.request("/api/display-name", {
      body: new URLSearchParams({ displayName: "Test App Spotter" }),
      headers: {
        accept: "text/html",
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
      },
      method: "POST",
    });
    expect(posted.status).toBe(303);
    expect(posted.headers.get("location")).toBe("/");
    const welcomed = await (await app.request("/")).text();
    expect(welcomed).toContain("Welcome back, Test App Spotter.");
    await app.drainAfter();
  });
});
