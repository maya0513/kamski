import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, generateOpenApi, sse } from "../src/index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch-helpers.ts";

async function* iterate<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

describe("generateOpenApi sse outputs", () => {
  it("describes each declared event as an event envelope schema", () => {
    const discovery = v.object({ find: v.string() }),
      feed = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse({ discovery, tick: v.number() }),
          path: "/events",
        },
        () => iterate<never>([]),
      ),
      doc = generateOpenApi([entryOf(feed)], { title: "T", version: "0" }) as {
        paths: Record<string, Record<string, Record<string, unknown>>>;
      },
      operation = doc.paths["/events"]?.get as Record<string, unknown>,
      responses = operation.responses as Record<string, Record<string, unknown>>;
    expect(responses["200"]).toEqual({
      content: {
        "text/event-stream": {
          schema: {
            oneOf: [
              {
                properties: {
                  data: {
                    properties: { find: { type: "string" } },
                    required: ["find"],
                    type: "object",
                  },
                  event: { const: "discovery" },
                },
                required: ["data", "event"],
                type: "object",
              },
              {
                properties: {
                  data: { type: "number" },
                  event: { const: "tick" },
                },
                required: ["data", "event"],
                type: "object",
              },
            ],
          },
        },
      },
      description: "OK",
    });
  });
});
