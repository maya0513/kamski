import type { OAuthProvider, PasskeyPolicy } from "@kamski-js/auth";
import { absoluteSiteUrl } from "@kamski-js/backend";
import type { User } from "./data.ts";
import type { AppEnv } from "./env.ts";
import {
  createMockOAuthState,
  MOCK_OAUTH_CLIENT_ID,
  MOCK_OAUTH_CLIENT_SECRET,
  mockOAuthFetch,
  type MockOAuthState,
} from "./mock-oauth-provider.ts";

export interface OAuthSettings {
  authorizationUrl: string;
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  userinfoUrl: string;
}

export interface OAuthExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

export interface OAuthExchangeResult {
  detail: string;
  user: User | null;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const oauthScopes = ["openid", "profile", "email"] as const;

export function oauthSettings(env: AppEnv): OAuthSettings | null {
  const {
    OAUTH_AUTHORIZATION_URL: authorizationUrl,
    OAUTH_CLIENT_ID: clientId,
    OAUTH_CLIENT_SECRET: clientSecret,
    OAUTH_TOKEN_URL: tokenUrl,
    OAUTH_USERINFO_URL: userinfoUrl,
  } = env;
  const declared = [
    ["OAUTH_AUTHORIZATION_URL", authorizationUrl],
    ["OAUTH_CLIENT_ID", clientId],
    ["OAUTH_CLIENT_SECRET", clientSecret],
    ["OAUTH_TOKEN_URL", tokenUrl],
    ["OAUTH_USERINFO_URL", userinfoUrl],
  ] as const;
  const missing = declared.filter(([, value]) => value === undefined).map(([name]) => name);
  if (
    authorizationUrl === undefined ||
    clientId === undefined ||
    clientSecret === undefined ||
    tokenUrl === undefined ||
    userinfoUrl === undefined
  ) {
    if (missing.length === declared.length) {
      return null;
    }
    throw new Error(
      `OAuth provider configuration is incomplete: set ${missing.join(", ")} or unset every OAUTH_* variable`,
    );
  }
  return { authorizationUrl, clientId, clientSecret, tokenUrl, userinfoUrl };
}

export type OAuthMode = "mock" | "provider" | "unavailable";

export function oauthMode(env: AppEnv): OAuthMode {
  if (oauthSettings(env) !== null) {
    return "provider";
  }
  return env.APP_ENV === "development" ? "mock" : "unavailable";
}

export function mockOAuthSettings(site: string | undefined): OAuthSettings {
  return {
    authorizationUrl: absoluteSiteUrl(site, "/api/auth/mock/authorize"),
    clientId: MOCK_OAUTH_CLIENT_ID,
    clientSecret: MOCK_OAUTH_CLIENT_SECRET,
    tokenUrl: absoluteSiteUrl(site, "/api/auth/mock/token"),
    userinfoUrl: absoluteSiteUrl(site, "/api/auth/mock/userinfo"),
  };
}

export function oauthProviderFor(env: AppEnv, site: string | undefined): OAuthProvider {
  const settings = oauthSettings(env);
  if (settings !== null) {
    return {
      authorizationUrl: settings.authorizationUrl,
      clientId: settings.clientId,
      scopes: oauthScopes,
    };
  }
  if (env.APP_ENV === "development") {
    const mock = mockOAuthSettings(site);
    return {
      authorizationUrl: mock.authorizationUrl,
      clientId: mock.clientId,
      scopes: oauthScopes,
    };
  }
  throw new Error(
    "OAuth sign-in is not configured: set OAUTH_AUTHORIZATION_URL, OAUTH_CLIENT_ID, " +
      "OAUTH_CLIENT_SECRET, OAUTH_TOKEN_URL, and OAUTH_USERINFO_URL, " +
      "or run in development to use the mock provider",
  );
}

export function oauthRedirectUri(site: string | undefined): string {
  return absoluteSiteUrl(site, "/api/auth/oauth/callback");
}

export function passkeyPolicyFor(
  env: AppEnv,
  site: string | undefined,
): PasskeyPolicy & { rpName: string } {
  const origin = new URL(absoluteSiteUrl(site, "/")),
    origins = [origin.origin];
  if (env.APP_ENV === "development" && !origins.includes("http://localhost")) {
    origins.push("http://localhost");
  }
  return {
    origins,
    rpId: env.PASSKEY_RP_ID ?? origin.hostname,
    rpName: "Admin Console",
  };
}

function stringField(value: unknown, field: string): string | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const entry = (value as Record<string, unknown>)[field];
  return typeof entry === "string" && entry !== "" ? entry : null;
}

async function providerExchange(
  settings: OAuthSettings,
  users: readonly User[],
  input: OAuthExchangeInput,
  fetchImpl: FetchLike,
): Promise<OAuthExchangeResult> {
  const tokenResponse = await fetchImpl(settings.tokenUrl, {
    body: new URLSearchParams({
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: input.redirectUri,
    }),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });
  if (!tokenResponse.ok) {
    return { detail: `token endpoint answered ${tokenResponse.status}`, user: null };
  }
  const accessToken = stringField(await tokenResponse.json(), "access_token");
  if (accessToken === null) {
    return { detail: "token endpoint returned no access token", user: null };
  }
  const userinfoResponse = await fetchImpl(settings.userinfoUrl, {
    headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
    method: "GET",
  });
  if (!userinfoResponse.ok) {
    return { detail: `userinfo endpoint answered ${userinfoResponse.status}`, user: null };
  }
  const userinfo: unknown = await userinfoResponse.json(),
    email = stringField(userinfo, "email");
  if (email === null) {
    return { detail: "userinfo endpoint returned no email", user: null };
  }
  if (
    typeof userinfo === "object" &&
    userinfo !== null &&
    (userinfo as Record<string, unknown>).email_verified === false
  ) {
    return { detail: "userinfo email is not verified", user: null };
  }
  const user = users.find((entry) => entry.email.toLowerCase() === email.toLowerCase()) ?? null;
  return user === null
    ? { detail: "userinfo email matches no console user", user: null }
    : { detail: email, user };
}

export interface OAuthExchangeOptions {
  fetchImpl?: FetchLike;
  mockState?: MockOAuthState;
  site?: string | undefined;
}

export async function exchangeOAuthCode(
  env: AppEnv,
  users: readonly User[],
  input: OAuthExchangeInput,
  options: OAuthExchangeOptions = {},
): Promise<OAuthExchangeResult> {
  const settings = oauthSettings(env);
  if (settings === null && env.APP_ENV !== "development") {
    return { detail: "oauth provider is not configured", user: null };
  }
  const effective = settings ?? mockOAuthSettings(options.site),
    fetchImpl =
      options.fetchImpl ??
      (settings === null
        ? mockOAuthFetch(options.mockState ?? createMockOAuthState(), effective)
        : (url: string, init?: RequestInit) => fetch(url, init));
  try {
    return await providerExchange(effective, users, input, fetchImpl);
  } catch {
    return { detail: "provider request failed", user: null };
  }
}
