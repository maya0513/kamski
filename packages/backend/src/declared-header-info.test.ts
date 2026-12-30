import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, noContent, withResponse } from "./index.ts";
import { v } from "@kamski-js/validation";
import { declaredErrorInfo } from "./endpoints/declared-response.ts";

describe("declared header info", () => {
  it("lists success and error headers with their requirement and the no-content mark", () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        errors: {
          412: {
            description: "Stale.",
            headers: { etag: { description: "Current tag.", required: true } },
            schema: v.object({ error: v.string() }),
          },
          404: v.object({ error: v.string() }),
        },
        invalidates: [],
        method: "DELETE",
        output: noContent(),
        path: "/records",
        responseHeaders: {
          "x-note": "A note.",
          etag: { description: "New tag.", required: true },
        },
      },
      async () => withResponse(undefined, { headers: { etag: '"v2"' } }),
    );
    expect(declaredErrorInfo(ep)).toEqual({
      errorHeaders: { 412: [{ name: "etag", required: true }] },
      errorStatuses: [404, 412],
      noContent: true,
      rawErrorStatuses: [],
      responseHeaders: [
        { name: "etag", required: true },
        { name: "x-note", required: false },
      ],
    });
  });
});
