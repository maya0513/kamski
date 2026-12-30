import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  defineRequirement,
  endpointDeclaration,
  type Endpoint,
} from "@kamski-js/backend";
import { createMemoryAuthStateStore, createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  defineLoginEndpoint,
  defineLogoutEndpoint,
  defineOAuthEndpoints,
  definePasskeyEndpoints,
  definePasswordChangeEndpoint,
  definePasswordResetConfirmEndpoint,
  definePasswordResetRequestEndpoint,
  type PasskeyCredential,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { manager, type SessionData } from "./session.test-helpers.ts";
import { policy } from "./passkey.test-helpers.ts";

interface Ctx {
  credentials: Map<string, PasskeyCredential>;
}

function resetStore(): never {
  return {
    atomicity: "transactional",
    issueReplacingPreviousAndEnqueueingMailAtomically: async () => undefined,
    redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => ({
      kind: "invalid",
    }),
    scope: "process",
  } as never;
}

function everyAuthEndpoint(): Endpoint[] {
  const sessions = manager();
  const sessionRequirement = sessions.sessionRequirement();
  const csrfRequirement = sessions.csrfRequirement(sessionRequirement);
  const login = defineLoginEndpoint({
    authenticate: () => ({ id: "u-1", name: "Mina" }),
    output: v.object({ name: v.string() }),
    present: (principal) => ({ name: principal.name }),
    session: (principal): SessionData => ({ userId: principal.id }),
    sessions,
  });
  const logout = defineLogoutEndpoint({ csrfRequirement, sessionRequirement });
  const oauth = defineOAuthEndpoints<Ctx, { id: string }, SessionData>({
    exchange: async () => ({ id: "u-1" }),
    provider: {
      authorizationUrl: "https://provider.example/authorize",
      clientId: "client-1",
      scopes: ["openid"],
    },
    redirectUri: "https://app.example/api/auth/oauth/callback",
    session: (principal) => ({ userId: principal.id }),
    sessions,
    stateStore: createMemoryAuthStateStore(),
  });
  const signedIn = defineRequirement("signed-in", () => ({
    ok: true as const,
    value: { id: "u-1", name: "Mina" },
  }));
  const passkey = definePasskeyEndpoints<
    Ctx,
    { id: string; name: string },
    SessionData,
    { name: string },
    { id: string; name: string }
  >({
    challengeStore: createMemoryAuthStateStore(),
    credentialById: async () => null,
    credentialsOf: async () => [],
    output: v.object({ name: v.string() }),
    policy,
    present: (principal) => ({ name: principal.name }),
    register: async () => undefined,
    requirement: signedIn,
    session: (principal) => ({ userId: principal.id }),
    sessions,
    user: (auth) => ({ displayName: auth.name, id: auth.id, name: auth.name }),
  });
  const rateLimits = [{ limit: 10, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }];
  const passwordChange = definePasswordChangeEndpoint({
    csrfRequirement,
    hashPassword: async (password) => `hash:${password}`,
    passwordPolicy: { maxLength: 128, minLength: 8 },
    rateLimits,
    sessionRequirement,
    store: () => ({}) as never,
    userId: () => "u-1",
    verifyCurrentPassword: () => null,
  });
  const resetRequest = definePasswordResetRequestEndpoint<unknown, { email: string; id: string }>({
    findUser: () => ({ email: "mina@example.com", id: "u-1" }),
    mail: () => ({ body: "body", subject: "subject" }),
    rateLimits,
    recipient: (user: { email: string }) => user.email,
    site: () => "https://example.com",
    store: resetStore,
    userId: (user: { id: string }) => user.id,
  });
  const resetConfirm = definePasswordResetConfirmEndpoint({
    hashPassword: async (password) => `hash:${password}`,
    passwordPolicy: { maxLength: 128, minLength: 8 },
    rateLimits,
    store: resetStore,
  });
  return [
    login,
    logout,
    oauth.authorize,
    oauth.callback,
    passkey.registerOptions,
    passkey.registerVerify,
    passkey.authenticateOptions,
    passkey.authenticateVerify,
    passwordChange,
    resetRequest,
    resetConfirm,
  ] as Endpoint[];
}

describe("auth endpoint transport inventory", () => {
  it("inventories every auth endpoint from its declaration", () => {
    const inventory = everyAuthEndpoint().map((endpoint) => {
      const declaration = endpointDeclaration(endpoint);
      return `${declaration.method} ${declaration.path} ${declaration.transport.join(",")}`;
    });
    expect(inventory).toEqual([
      "POST /api/login fetch",
      "POST /api/logout fetch",
      "GET /api/auth/oauth fetch",
      "GET /api/auth/oauth/callback fetch",
      "POST /api/auth/passkey/register/options fetch",
      "POST /api/auth/passkey/register/verify fetch",
      "POST /api/auth/passkey/authenticate/options fetch",
      "POST /api/auth/passkey/authenticate/verify fetch",
      "POST /api/password-change fetch",
      "POST /api/password-reset/request fetch",
      "POST /api/password-reset/confirm fetch",
    ]);
  });

  it("rejects a native form submission to every state-changing auth endpoint", async () => {
    const endpoints = everyAuthEndpoint().filter((endpoint) =>
      ["DELETE", "PATCH", "POST", "PUT"].includes(endpoint.method),
    );
    expect(endpoints).toHaveLength(9);
    const dispatch = createDispatcher(
      endpoints.map((endpoint) => entryOf(endpoint)),
      {
        credentials: new Map(),
      },
    );
    const responses = await Promise.all(
      endpoints.map(async (endpoint) => ({
        endpoint,
        response: await dispatch(
          new Request(`http://localhost${endpoint.path}`, {
            body: "email=mina%40example.com&password=correct",
            headers: {
              accept: "text/html",
              "content-type": "application/x-www-form-urlencoded",
              "sec-fetch-dest": "document",
              "sec-fetch-mode": "navigate",
            },
            method: endpoint.method,
          }),
        ),
      })),
    );
    for (const { endpoint, response } of responses) {
      expect(response.status, `${endpoint.method} ${endpoint.path}`).toBe(403);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
  });
});
