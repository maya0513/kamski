import { defineEndpoint, raw } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { oauthMode, oauthRedirectUri } from "../server/auth-config.ts";
import { authorizeMockOAuth } from "../server/mock-oauth-provider.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      302: {
        description: "Redirect back to the OAuth callback with a mock authorization code.",
        headers: { location: "The OAuth callback URL carrying the code and state." },
        schema: raw("text/plain; charset=utf-8"),
      },
      400: {
        description: "The authorization request does not match the mock provider registration.",
        schema: raw("application/json"),
      },
      404: {
        description: "The mock provider only runs in development without a configured provider.",
        schema: raw("application/json"),
      },
      500: {
        description: "The mock provider has no admin user to sign in as.",
        schema: raw("application/json"),
      },
    },
    input: {
      query: v.object({
        client_id: v.optional(v.string()),
        code_challenge: v.optional(v.string()),
        code_challenge_method: v.optional(v.string()),
        nonce: v.optional(v.string()),
        redirect_uri: v.optional(v.string()),
        response_type: v.optional(v.string()),
        scope: v.optional(v.string()),
        state: v.optional(v.string()),
      }),
    },
    method: "GET",
    output: v.object({}),
    path: "/api/auth/mock/authorize",
  },
  (input, ctx: Readonly<AppCtx>): Response => {
    if (oauthMode(ctx.env) !== "mock") {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    const result = authorizeMockOAuth(
      ctx.mockOAuth,
      ctx.users,
      oauthRedirectUri(ctx.site),
      input.query,
    );
    if (result.status === 302) {
      return new Response(null, {
        headers: { "content-type": "text/plain; charset=utf-8", location: result.location },
        status: 302,
      });
    }
    return Response.json(
      { error: result.status === 400 ? "invalid_request" : "server_error", detail: result.detail },
      { status: result.status },
    );
  },
);
