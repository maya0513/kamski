import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import config from "../kamski.config.ts";
import { createCtx, type AppCtx } from "../kamski.server.ts";
import { testPlatform } from "../server/env.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import me from "../endpoints/me.ts";
import postBatch from "../endpoints/post-batch.ts";
import posts from "../endpoints/posts.ts";
import thumbnail from "../endpoints/thumbnail.ts";

const declarations = [login, logout, me, postBatch, posts, thumbnail];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
}

export function makeCtx(
  env: Record<string, string | undefined> = {},
  options: { production?: boolean } = {},
): AppCtx {
  const platform = testPlatform(env, options);
  return { ...createCtx(platform), bindings: platform.bindings, env: platform.env };
}

export function makeApp(env: Record<string, string | undefined> = {}): TestApp {
  const ctx = makeCtx(env);
  const client = createTestClient(declarations, {
    clientIp: "203.0.113.10",
    ctx,
    maxBodyBytes: config.maxBodyBytes as number,
  });
  return { client, ctx, dispatch: client.dispatch };
}

export type CallOptions = TestRequestOptions;

export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<Response> {
  return app.client.request(method, path, options);
}

export interface LoggedIn {
  cookie: string;
  csrf: string;
}

export async function logIn(app: TestApp, email: string, password: string): Promise<LoggedIn> {
  const response = await call(app, "POST", "/api/login", { body: { email, password } });
  if (response.status !== 200) {
    throw new Error(`login failed with status ${response.status}`);
  }
  const session = app.client.cookieValue("photodesk_session"),
    csrf = app.client.cookieValue("kamski_csrf");
  if (session === undefined || csrf === undefined) {
    throw new Error("login response did not set both the session and CSRF cookies");
  }
  return { cookie: `photodesk_session=${session}`, csrf };
}

export async function directSession(app: TestApp, email: string): Promise<LoggedIn> {
  const user = app.ctx.users.find((entry) => entry.email === email);
  if (user === undefined) {
    throw new Error(`unknown seed user ${email}`);
  }
  const { csrfSetCookie, setCookie } = await app.ctx.sessions.createSession({
    name: user.name,
    role: user.role,
    userId: user.id,
  });
  return {
    cookie: setCookie.split(";")[0] as string,
    csrf: (csrfSetCookie.split(";")[0] as string).slice("kamski_csrf=".length),
  };
}
