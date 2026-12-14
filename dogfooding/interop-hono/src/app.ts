import { dispatchRequest } from "@kamski-js/backend";
import { Hono } from "hono";
import type { AppCtx } from "./notes.ts";
import { routes } from "./routes.generated.ts";

export function createApp(ctx: AppCtx): Hono {
  const app = new Hono();
  app.get("/", (c) =>
    c.html(
      '<!doctype html><html lang="en"><head><title>Field Notes (Hono host)</title></head>' +
        "<body><main><h1>Field Notes</h1><p>A Hono app hosting kamski backend endpoints " +
        'under /api.</p><p><a href="/api/notes">/api/notes</a></p></main></body></html>',
    ),
  );
  app.get("/host/health", (c) => c.json({ host: "hono", status: "ok" }));
  app.all("/api/*", async (c) => {
    const response = await dispatchRequest(routes, c.req.raw, { ctx });
    if (response === null) {
      return c.json({ error: "host_not_found" }, 404);
    }
    return response;
  });
  app.notFound((c) => c.json({ error: "host_not_found" }, 404));
  return app;
}
