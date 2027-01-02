import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

describe("library observability", () => {
  it("logs, traces, and records a borrow after the response", async () => {
    const app = makeApp();
    app.ctx.circulationLog.push(
      ...Array.from({ length: 30 }, (_, index) => `earlier borrow ${index}`),
    );
    const theo = await logIn(app, "theo@library.example", "reading-card");
    const response = await call(app, "POST", "/api/books/salt-and-cedar/borrow", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(response.status).toBe(200);
    const loan = (await response.json()) as { id: string };
    await app.client.drainAfter();
    expect(app.ctx.circulationLog[0]).toBe(`borrowed salt-and-cedar as ${loan.id}`);
    expect(app.ctx.circulationLog).toHaveLength(30);
    const record = app.ctx.observability.logger.records.find(
      (entry) => entry.event === "book.borrowed",
    );
    expect(record).toBeDefined();
    expect(
      app.ctx.observability.tracer.spans.some((span) => span.name === "circulation.borrow"),
    ).toBe(true);
  });
});
