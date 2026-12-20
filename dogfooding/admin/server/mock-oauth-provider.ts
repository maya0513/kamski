import type { User } from "./data.ts";

export const MOCK_OAUTH_CLIENT_ID = "admin-console";
export const MOCK_OAUTH_CLIENT_SECRET = "mock-client-secret";

const CODE_TTL_MS = 600_000;
const TOKEN_TTL_MS = 3_600_000;

interface MockCode {
  challenge: string;
  email: string;
  expiresAt: number;
  name: string;
  redirectUri: string;
  userId: string;
}

interface MockToken {
  email: string;
  expiresAt: number;
  name: string;
  userId: string;
}

export interface MockOAuthState {
  codes: Map<string, MockCode>;
  tokens: Map<string, MockToken>;
}

export function createMockOAuthState(): MockOAuthState {
  return { codes: new Map(), tokens: new Map() };
}

export interface MockAuthorizeQuery {
  client_id?: string | undefined;
  code_challenge?: string | undefined;
  code_challenge_method?: string | undefined;
  redirect_uri?: string | undefined;
  response_type?: string | undefined;
  state?: string | undefined;
}

export type MockAuthorizeResult =
  | { location: string; status: 302 }
  | { detail: string; status: 400 | 500 };

export function authorizeMockOAuth(
  state: MockOAuthState,
  users: readonly User[],
  expectedRedirectUri: string,
  query: MockAuthorizeQuery,
): MockAuthorizeResult {
  const invalid = (detail: string): MockAuthorizeResult => ({ detail, status: 400 });
  if (query.response_type !== "code") {
    return invalid("response_type must be code");
  }
  if (query.client_id !== MOCK_OAUTH_CLIENT_ID) {
    return invalid(`client_id must be ${MOCK_OAUTH_CLIENT_ID}`);
  }
  if (query.redirect_uri !== expectedRedirectUri) {
    return invalid(`redirect_uri must be ${expectedRedirectUri}`);
  }
  if (query.state === undefined || query.state === "") {
    return invalid("state is required");
  }
  if (query.code_challenge === undefined || query.code_challenge === "") {
    return invalid("code_challenge is required");
  }
  if (query.code_challenge_method !== "S256") {
    return invalid("code_challenge_method must be S256");
  }
  const admin = users.find((user) => user.role === "admin");
  if (admin === undefined) {
    return { detail: "mock provider has no admin user to sign in as", status: 500 };
  }
  const code = crypto.randomUUID();
  state.codes.set(code, {
    challenge: query.code_challenge,
    email: admin.email,
    expiresAt: Date.now() + CODE_TTL_MS,
    name: admin.name,
    redirectUri: expectedRedirectUri,
    userId: admin.id,
  });
  const location = new URL(expectedRedirectUri);
  location.searchParams.set("code", code);
  location.searchParams.set("state", query.state);
  return { location: location.toString(), status: 302 };
}

export interface MockOAuthSettings {
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  userinfoUrl: string;
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function oauthError(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

async function mockToken(
  state: MockOAuthState,
  settings: MockOAuthSettings,
  init: RequestInit | undefined,
): Promise<Response> {
  const params = new URLSearchParams(String(init?.body ?? ""));
  if (params.get("grant_type") !== "authorization_code") {
    return oauthError(400, "unsupported_grant_type");
  }
  if (
    params.get("client_id") !== settings.clientId ||
    params.get("client_secret") !== settings.clientSecret
  ) {
    return oauthError(401, "invalid_client");
  }
  const code = params.get("code") ?? "",
    stored = state.codes.get(code);
  state.codes.delete(code);
  if (stored === undefined || stored.expiresAt <= Date.now()) {
    return oauthError(400, "invalid_grant");
  }
  if (params.get("redirect_uri") !== stored.redirectUri) {
    return oauthError(400, "invalid_grant");
  }
  const verifier = params.get("code_verifier") ?? "";
  if ((await sha256Base64Url(verifier)) !== stored.challenge) {
    return oauthError(400, "invalid_grant");
  }
  const accessToken = crypto.randomUUID();
  state.tokens.set(accessToken, {
    email: stored.email,
    expiresAt: Date.now() + TOKEN_TTL_MS,
    name: stored.name,
    userId: stored.userId,
  });
  return Response.json({
    access_token: accessToken,
    expires_in: TOKEN_TTL_MS / 1000,
    token_type: "Bearer",
  });
}

function mockUserinfo(state: MockOAuthState, init: RequestInit | undefined): Response {
  const headers = new Headers(init?.headers),
    authorization = headers.get("authorization") ?? "",
    token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "",
    stored = state.tokens.get(token);
  if (stored === undefined || stored.expiresAt <= Date.now()) {
    return oauthError(401, "invalid_token");
  }
  return Response.json({
    email: stored.email,
    email_verified: true,
    name: stored.name,
    sub: stored.userId,
  });
}

export function mockOAuthFetch(
  state: MockOAuthState,
  settings: MockOAuthSettings,
): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    if (url === settings.tokenUrl && init?.method === "POST") {
      return mockToken(state, settings, init);
    }
    if (url === settings.userinfoUrl && (init?.method ?? "GET") === "GET") {
      return mockUserinfo(state, init);
    }
    return oauthError(404, "not_found");
  };
}
