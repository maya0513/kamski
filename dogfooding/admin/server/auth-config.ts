import type { OAuthProvider, PasskeyPolicy } from "@kamski-js/auth";
import type { User } from "./data.ts";
import type { AppEnv } from "./env.ts";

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
  if (missing.length === declared.length) {
    return null;
  }
  if (missing.length > 0) {
    throw new Error(
      `OAuth provider configuration is incomplete: set ${missing.join(", ")} or unset every OAUTH_* variable`,
    );
  }
  if (
    authorizationUrl === undefined ||
    clientId === undefined ||
    clientSecret === undefined ||
    tokenUrl === undefined ||
    userinfoUrl === undefined
  ) {
    return null;
  }
  return { authorizationUrl, clientId, clientSecret, tokenUrl, userinfoUrl };
}

export function oauthProviderFor(env: AppEnv): OAuthProvider {
  const settings = oauthSettings(env);
  if (settings === null) {
    return {
      authorizationUrl: "https://provider.example/authorize",
      clientId: "admin-console",
      scopes: oauthScopes,
    };
  }
  return {
    authorizationUrl: settings.authorizationUrl,
    clientId: settings.clientId,
    scopes: oauthScopes,
  };
}

export function oauthRedirectUri(env: AppEnv): string {
  return `${new URL(env.ORIGIN).origin}/api/auth/oauth/callback`;
}

export function passkeyPolicyFor(env: AppEnv): PasskeyPolicy & { rpName: string } {
  const origin = new URL(env.ORIGIN),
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

function demoExchange(env: AppEnv, users: readonly User[], code: string): OAuthExchangeResult {
  if (env.APP_ENV !== "development") {
    return { detail: "demo provider is disabled outside development", user: null };
  }
  if (code !== "demo-admin") {
    return { detail: "demo provider rejected the code", user: null };
  }
  const user = users.find((entry) => entry.role === "admin") ?? null;
  return user === null
    ? { detail: "demo provider found no admin user", user: null }
    : { detail: "demo provider", user };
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

export async function exchangeOAuthCode(
  env: AppEnv,
  users: readonly User[],
  input: OAuthExchangeInput,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): Promise<OAuthExchangeResult> {
  const settings = oauthSettings(env);
  if (settings === null) {
    return demoExchange(env, users, input.code);
  }
  try {
    return await providerExchange(settings, users, input, fetchImpl);
  } catch {
    return { detail: "provider request failed", user: null };
  }
}
