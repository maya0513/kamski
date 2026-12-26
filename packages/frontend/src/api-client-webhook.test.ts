import { describe, expect, it } from "vite-plus/test";
import { makeCapturedClient } from "./api-client.test-helpers.ts";
import { createApiClient } from "./client/api-client.ts";

interface LooseFormClient {
  form(key: string): unknown;
}

const routes = [
  { key: "POST /webhooks/payment", method: "POST", path: "/webhooks/payment", webhook: true },
  { key: "GET /health", method: "GET", path: "/health" },
];

describe("api client webhook", () => {
  it("refuses to call a signed webhook endpoint from the generated client", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await expect(
      client.request("POST /webhooks/payment", { body: { event: "payment.succeeded" } }),
    ).rejects.toThrow("signed webhook endpoint");
    await expect(
      client.request("POST /webhooks/payment", { body: { event: "payment.succeeded" } }),
    ).rejects.toThrow("declare a separate endpoint for browser use");
    expect(calls).toHaveLength(0);
    await client.request("GET /health");
    expect(calls).toHaveLength(1);
  });

  it("refuses to build form controls for a signed webhook endpoint", () => {
    const client: unknown = createApiClient(routes);
    expect(() => (client as LooseFormClient).form("POST /webhooks/payment")).toThrow(
      "signed webhook endpoint",
    );
  });
});
