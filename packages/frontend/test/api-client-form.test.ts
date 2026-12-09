import { describe, expect, it } from "vite-plus/test";
import { createApiClient, type ApiFetch } from "../src/client/api-client.ts";

interface LooseFormClient {
  form(key: string): { fields: Record<string, { errorFor: string; name: string }> };
}

const okFetch: ApiFetch = async () => {
  await Promise.resolve();
  return Response.json({}, { status: 200 });
};

function makeFormClient(): LooseFormClient {
  const client: unknown = createApiClient(
    [
      {
        bodyFields: { photo: { required: true }, tags: { array: true, required: true } },
        key: "POST /api/upload",
        method: "POST",
        path: "/api/upload",
      },
    ],
    { fetch: okFetch },
  );
  return client as LooseFormClient;
}

describe("createApiClient form controls", () => {
  it("returns field bindings built from the route's declared body fields", () => {
    const controls = makeFormClient().form("POST /api/upload");
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo" },
      tags: { errorFor: "tags", name: "tags" },
    });
  });

  it("throws for an unknown endpoint key", () => {
    expect(() => makeFormClient().form("POST /api/nope")).toThrow(
      "unknown endpoint key: POST /api/nope",
    );
  });
});
