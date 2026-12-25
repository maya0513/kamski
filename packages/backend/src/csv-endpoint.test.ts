import { describe, expect, it } from "vite-plus/test";
import { csv, defineEndpoint, json, withResponse } from "./index.ts";
import { v } from "@kamski-js/validation";
import { generateOpenApi } from "./build/openapi.ts";
import { csvValueResponse } from "./endpoints/declared-response.ts";
import { caller, entryOf } from "./dispatch.test-helpers.ts";

interface Row {
  actor: string;
  count: number;
}

const columns = [
  { name: "actor_id", value: (row: Row) => row.actor },
  { name: "count", value: (row: Row) => row.count },
];

async function* countedRows(counter: { produced: number }): AsyncIterable<Row> {
  counter.produced += 1;
  yield { actor: "a", count: 1 };
  counter.produced += 1;
  yield { actor: "b", count: 2 };
}

async function* failingRows(): AsyncIterable<Row> {
  yield { actor: "a", count: 1 };
  throw new Error("rows failed");
}

async function* failingFirstRows(fail = true): AsyncIterable<Row> {
  if (fail) {
    throw new Error("rows failed");
  }
  yield { actor: "a", count: 1 };
}

async function* invalidFirstRows(): AsyncIterable<Row> {
  yield { actor: "a", count: Number.POSITIVE_INFINITY };
}

async function* oneRow(): AsyncGenerator<Row> {
  yield { actor: "a", count: 1 };
}

async function* emptyRows(): AsyncIterable<Row> {
  yield* [];
}

async function* endlessRows(state: { returned: boolean }): AsyncIterable<Row> {
  try {
    for (;;) {
      yield { actor: "a", count: 1 };
    }
  } finally {
    state.returned = true;
  }
}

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

  it("streams async rows without materializing the export", async () => {
    const counter = { produced: 0 };
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv<Row>(columns, { filename: "監査.csv" }),
        path: "/stream.csv",
      },
      async () => countedRows(counter),
    );
    const response = await caller([entryOf(endpoint)], null)("/stream.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("filename*=UTF-8''");
    expect(counter.produced).toBe(1);
    expect(await response.text()).toBe("actor_id,count\na,1\nb,2\n");
    expect(counter.produced).toBe(2);
  });

  it("answers 500 when async rows fail before the first row", async () => {
    const cases = [
      ["/failing-first.csv", failingFirstRows],
      ["/invalid-first.csv", invalidFirstRows],
    ] as const;
    const responses = await Promise.all(
      cases.map(async ([path, rows]) => {
        const endpoint = defineEndpoint(
          { auth: "public", method: "GET", output: csv<Row>(columns), path },
          async () => rows(),
        );
        return caller([entryOf(endpoint)], null)(path);
      }),
    );
    for (const response of responses) {
      expect(response.status).toBe(500);
    }
    await Promise.all(
      responses.map(async (response) =>
        expect(response.json()).resolves.toEqual({ error: "response_validation_failed" }),
      ),
    );
    const emptyEndpoint = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/empty.csv" },
      async () => emptyRows(),
    );
    const emptyResponse = await caller([entryOf(emptyEndpoint)], null)("/empty.csv");
    expect(emptyResponse.status).toBe(200);
    expect(await emptyResponse.text()).toBe("actor_id,count\n");
  });

  it("aborts the stream when async rows fail after the first row and stops on cancel", async () => {
    const failingEndpoint = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/failing.csv" },
      async () => failingRows(),
    );
    const failingResponse = await caller([entryOf(failingEndpoint)], null)("/failing.csv");
    await expect(failingResponse.text()).rejects.toThrow("rows failed");

    const state = { returned: false };
    const endlessEndpoint = defineEndpoint(
      { auth: "public", method: "GET", output: csv<Row>(columns), path: "/endless.csv" },
      async () => endlessRows(state),
    );
    const endlessResponse = await caller([entryOf(endlessEndpoint)], null)("/endless.csv");
    const reader = endlessResponse.body?.getReader();
    if (reader === undefined) {
      throw new Error("stream body missing");
    }
    await reader.read();
    await reader.cancel();
    expect(state.returned).toBe(true);
  });
});

describe("csv endpoint errors", () => {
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
    const response = await csvValueResponse(endpoint, []);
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

describe("csv row source shape", () => {
  const endpoint = defineEndpoint(
    {
      auth: "public",
      method: "GET",
      output: csv<Row>(columns),
      path: "/shape.csv",
    },
    async () => [{ actor: "a", count: 1 }],
  );

  it("rejects null and function row sources", async () => {
    const nullResponse = await csvValueResponse(endpoint, null);
    expect(nullResponse.status).toBe(500);
    const functionRows = Object.assign(() => undefined, {
      *[Symbol.iterator](): Generator<Row> {
        yield { actor: "a", count: 1 };
      },
    });
    const functionResponse = await csvValueResponse(endpoint, functionRows);
    expect(functionResponse.status).toBe(500);
  });

  it("streams a single async row exactly", async () => {
    const response = await csvValueResponse(endpoint, oneRow());
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("actor_id,count\na,1\n");
  });

  it("waits for the row iterator to return on cancel", async () => {
    const gate = Promise.withResolvers<undefined>();
    let returned = false;
    const rows: AsyncIterable<Row> = {
      [Symbol.asyncIterator](): AsyncIterator<Row> {
        let first = true;
        return {
          next: async () => {
            if (first) {
              first = false;
              return { done: false, value: { actor: "a", count: 1 } };
            }
            return { done: false, value: { actor: "b", count: 2 } };
          },
          return: async () => {
            await gate.promise;
            returned = true;
            return { done: true, value: undefined };
          },
        };
      },
    };
    const response = await csvValueResponse(endpoint, rows);
    const reader = response.body?.getReader();
    await reader?.read();
    let cancelled = false;
    const cancelling = reader?.cancel().then(() => {
      cancelled = true;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(cancelled).toBe(false);
    gate.resolve(undefined);
    await cancelling;
    expect(returned).toBe(true);
  });
});
