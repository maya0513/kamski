import { describe, expect, it } from "vite-plus/test";
import { csv, defineEndpoint, json, withResponse } from "../src/index.ts";
import { v } from "@kamski-js/validation";
import { generateOpenApi } from "../src/build/openapi.ts";
import { csvValueResponse } from "../src/endpoints/declared-response.ts";
import { caller, entryOf } from "./dispatch-helpers.ts";

interface Row {
  actor: string;
  count: number;
}

const columns = [
  { name: "actor_id", value: (row: Row) => row.actor },
  { name: "count", value: (row: Row) => row.count },
];

describe("csv endpoints", () => {
  it("serializes declared columns with filename and supplied headers", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 404: v.object({ error: v.literal("missing") }) },
        method: "GET",
        output: csv<Row>(columns, { filename: "rows.csv" }),
        path: "/rows.csv",
        responseHeaders: { "x-export": { required: true } },
      },
      async () =>
        withResponse([{ actor: "=2+5", count: 2 }], {
          headers: { "x-export": "yes" },
          setCookie: "seen=1; Path=/",
        }),
    );
    const response = await caller([entryOf(endpoint)], null)("/rows.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="rows.csv"');
    expect(response.headers.get("x-export")).toBe("yes");
    expect(response.headers.getSetCookie()).toEqual(["seen=1; Path=/"]);
    expect(await response.text()).toBe("actor_id,count\n'=2+5,2\n");
  });

  it("serves declared errors as json beside a csv success", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 404: v.object({ error: v.literal("missing") }) },
        method: "GET",
        output: csv<Row>(columns),
        path: "/maybe.csv",
      },
      async () => json(404, { error: "missing" }) as never,
    );
    const response = await caller([entryOf(endpoint)], null)("/maybe.csv");
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "missing" });
  });

  it("fails closed when rows or supplied headers do not match the declaration", async () => {
    const notRows = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/bad.csv" },
      async () => 42 as never,
    );
    const badValue = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/bad-value.csv" },
      async () => [{ actor: "a", count: Number.POSITIVE_INFINITY }],
    );
    const missingHeader = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv<Row>(columns),
        path: "/missing-header.csv",
        responseHeaders: { "x-export": { required: true } },
      },
      async () => [{ actor: "a", count: 1 }],
    );
    const cases = [
      [notRows, "/bad.csv"],
      [badValue, "/bad-value.csv"],
      [missingHeader, "/missing-header.csv"],
    ] as const;
    const responses = await Promise.all(
      cases.map(async ([endpoint, path]) => caller([entryOf(endpoint)], null)(path)),
    );
    for (const response of responses) {
      expect(response.status).toBe(500);
    }
    await Promise.all(
      responses.map(async (response) =>
        expect(response.json()).resolves.toEqual({ error: "response_validation_failed" }),
      ),
    );
  });

  it("serves bare rows without a download filename", async () => {
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/bare.csv" },
      async () => [{ actor: "a", count: 1 }],
    );
    const response = await caller([entryOf(endpoint)], null)("/bare.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).toBe("actor_id,count\na,1\n");
  });

  it("fails closed when the endpoint output is not csv", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/plain",
      },
      async () => ({ ok: true }),
    );
    const response = csvValueResponse(endpoint, []);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("describes the csv success in OpenAPI", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv<Row>(columns, { filename: "rows.csv" }),
        path: "/rows.csv",
        responseHeaders: { "x-export": { required: true } },
      },
      async () => [],
    );
    const bare = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/bare.csv" },
      async () => [],
    );
    const document = generateOpenApi([entryOf(endpoint), entryOf(bare)], {
      title: "t",
      version: "1",
    }) as {
      paths: Record<string, { get: { responses: Record<string, unknown> } }>;
    };
    expect(document.paths["/rows.csv"]?.get.responses["200"]).toMatchObject({
      content: { "text/csv; charset=utf-8": { schema: { type: "string" } } },
      headers: { "x-export": { required: true } },
    });
    expect(document.paths["/bare.csv"]?.get.responses["200"]).toMatchObject({
      content: { "text/csv; charset=utf-8": { schema: { type: "string" } } },
    });
    expect(document.paths["/bare.csv"]?.get.responses["200"]).not.toHaveProperty("headers");
  });
});
