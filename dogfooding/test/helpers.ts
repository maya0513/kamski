import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import type { LoadContext } from "@kamski-js/frontend";
import { createCtx, hooks, type AppCtx } from "../kamski.server.ts";
import adminInvalidate from "../endpoints/admin-invalidate.ts";
import appraisals from "../endpoints/appraisals.ts";
import cartQuote from "../endpoints/cart-quote.ts";
import checkout from "../endpoints/checkout.ts";
import digEvents from "../endpoints/dig-events.ts";
import health from "../endpoints/health.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import me from "../endpoints/me.ts";
import orders from "../endpoints/orders.ts";
import profile from "../endpoints/profile.ts";
import researchSpecimens from "../endpoints/research-specimens.ts";
import specimenDetail from "../endpoints/specimen-detail.ts";
import specimens from "../endpoints/specimens.ts";

const declarations = [
  health,
  specimens,
  specimenDetail,
  cartQuote,
  login,
  logout,
  me,
  profile,
  orders,
  checkout,
  appraisals,
  digEvents,
  researchSpecimens,
  adminInvalidate,
];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
}

export function makeApp(): TestApp {
  const ctx = createCtx();
  const client = createTestClient(declarations, { ctx, hooks });
  return { client, ctx, dispatch: client.dispatch };
}

export function loadContext(partial: {
  ctx: AppCtx;
  params?: Record<string, string>;
  request?: Request;
}): LoadContext<AppCtx> {
  return {
    ctx: partial.ctx,
    params: partial.params ?? {},
    request: partial.request ?? new Request("http://localhost/"),
  };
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

export function authedRequest(path: string, cookie: string): Request {
  const request = new Request(`http://localhost${path}`);
  request.headers.set("cookie", cookie);
  return request;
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
  const setCookies = response.headers.getSetCookie();
  const sessionCookie = setCookies.find((value) => value.startsWith("saurus_session="));
  const csrfCookie = setCookies.find((value) => value.startsWith("kamski_csrf="));
  if (sessionCookie === undefined || csrfCookie === undefined) {
    throw new Error("login response did not set both the session and CSRF cookies");
  }
  return {
    cookie: sessionCookie.split(";")[0] as string,
    csrf: (csrfCookie.split(";")[0] as string).slice("kamski_csrf=".length),
  };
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
