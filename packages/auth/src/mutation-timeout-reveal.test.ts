import { createDispatcher } from "@kamski-js/backend";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { describe, expect, it } from "vite-plus/test";
import { entryOf } from "./dispatch.test-helpers.ts";
import { definePasswordResetRequestEndpoint } from "./password-reset-endpoints.ts";

describe("password reset mail without an html alternative", () => {
  it("hands the store a mail object with no html key", async () => {
    const issued: { mail: Record<string, unknown> }[] = [];
    const store = {
      atomicity: "transactional",
      issueReplacingPreviousAndEnqueueingMailAtomically: async (args: {
        mail: Record<string, unknown>;
      }) => {
        issued.push(args);
      },
      redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => null,
      scope: "process",
    };
    const endpoint = definePasswordResetRequestEndpoint({
      findUser: () => ({ email: "mina@example.com", id: "u-mina" }),
      mail: (_user, link) => ({ body: `reset here: ${link}`, subject: "Reset your password" }),
      rateLimits: [{ limit: 3, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }],
      recipient: (user) => user.email,
      site: () => "https://example.com",
      store: () => store as never,
      userId: (user) => user.id,
    });
    const handler = createDispatcher([entryOf(endpoint)], {});
    const response = await handler(
      new Request("http://localhost/api/password-reset/request", {
        body: JSON.stringify({ email: "mina@example.com" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(200);
    expect(issued).toHaveLength(1);
    expect(issued[0]?.mail).not.toHaveProperty("html");
    expect(Object.keys(issued[0]?.mail ?? {}).toSorted()).toEqual([
      "body",
      "idempotencyKey",
      "recipient",
      "subject",
    ]);
  });
});
