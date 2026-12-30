import { describe, expect, it } from "vite-plus/test";
import { createApiClient, type ApiFetch } from "./client/api-client.ts";
import { apiRouteDataFromDeclarations } from "./client/api-routes.ts";

describe("api client transport", () => {
  it("marks generated fetch calls, including multipart, as the fetch transport", async () => {
    const calls: { init: RequestInit; url: string }[] = [];
    const fetchImpl: ApiFetch = async (url, init) => {
      await Promise.resolve();
      calls.push({ init, url });
      return Response.json({ ok: true });
    };
    const client = createApiClient(
      [
        { key: "POST /api/echo", method: "POST", path: "/api/echo", transport: ["fetch"] },
        {
          key: "POST /api/upload",
          method: "POST",
          multipart: true,
          path: "/api/upload",
          transport: ["fetch", "form"],
        },
      ],
      { fetch: fetchImpl },
    ) as unknown as {
      request(key: string, input: { body: unknown }): Promise<unknown>;
    };
    await client.request("POST /api/echo", { body: { text: "hi" } });
    await client.request("POST /api/upload", { body: { title: "sea" } });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.init.headers).toMatchObject({ "x-kamski-transport": "fetch" });
    }
    expect(calls[1]?.init.body).toBeInstanceOf(FormData);
  });

  it("refuses request() for a form-only endpoint and keeps its form attrs", async () => {
    const client = createApiClient(
      [
        {
          bodyFields: { name: { required: true } },
          key: "POST /api/join",
          method: "POST",
          path: "/api/join",
          transport: ["form"],
        },
      ],
      {
        fetch: async () => {
          await Promise.resolve();
          return Response.json({ ok: true });
        },
      },
    ) as unknown as {
      form(key: string): { attrs: unknown };
      request(key: string, input: { body: unknown }): Promise<unknown>;
    };
    await expect(client.request("POST /api/join", { body: { name: "maya" } })).rejects.toThrow(
      "does not accept the fetch transport",
    );
    expect(client.form("POST /api/join").attrs).toEqual({
      action: "/api/join",
      method: "post",
    });
  });

  it("carries transport from endpoint declarations into route data", () => {
    const routes = apiRouteDataFromDeclarations([
      {
        body: { description: null, kind: "none" },
        cors: null,
        errors: [],
        idempotency: null,
        method: "POST",
        output: { kind: "json" },
        path: "/api/join",
        responseHeaders: {},
        transport: ["fetch", "form"],
        webhook: null,
      },
    ]);
    expect(routes[0]?.transport).toEqual(["fetch", "form"]);
  });
});
