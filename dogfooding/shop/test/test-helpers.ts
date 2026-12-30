import {
  createJobsHarness,
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import { currentPageCacheStore } from "#kamski/page-cache";
import type { ServerContext } from "@kamski-js/frontend";
import config from "../kamski.config.ts";
import { createCtx, type AppCtx, type BaseCtx } from "../kamski.server.ts";
import adminInvalidate from "../endpoints/admin-invalidate.ts";
import cartQuote from "../endpoints/cart-quote.ts";
import checkout from "../endpoints/checkout.ts";
import health from "../endpoints/health.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import me from "../endpoints/me.ts";
import coupons from "../endpoints/coupons.ts";
import orderCancel from "../endpoints/order-cancel.ts";
import orderDetail from "../endpoints/order-detail.ts";
import orders from "../endpoints/orders.ts";
import paymentWebhook from "../endpoints/payment-webhook.ts";
import passwordResetConfirm from "../endpoints/password-reset-confirm.ts";
import passwordChange from "../endpoints/password-change.ts";
import passwordResetRequest from "../endpoints/password-reset-request.ts";
import { INITIAL_AUTH_VERSION, sessionDataFor } from "../server/session-version.ts";
import { jobs } from "../server/jobs.ts";
import { testPlatform } from "../server/env.ts";

const declarations = [
  health,
  cartQuote,
  coupons,
  login,
  logout,
  me,
  orders,
  orderDetail,
  orderCancel,
  checkout,
  adminInvalidate,
  passwordResetRequest,
  passwordResetConfirm,
  passwordChange,
  paymentWebhook,
];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
  jobs: ReturnType<typeof makeJobsHarness>;
}

export function makeCtx(
  env: Record<string, string | undefined> = {},
  options: {
    bindings?: Record<string, unknown>;
    production?: boolean;
    site?: string | undefined;
  } = {},
): BaseCtx {
  const platform = testPlatform(env, options);
  return { ...createCtx(platform), bindings: platform.bindings, env: platform.env };
}

function makeJobsHarness(env: unknown, server: ServerContext) {
  return createJobsHarness({
    createCtx: () => makeCtx((env ?? {}) as Record<string, string | undefined>, { site: server.site }),
    jobs,
  });
}

async function invalidateCache(tags: readonly string[]): Promise<void> {
  await currentPageCacheStore().invalidateTags(tags);
}

export function makeApp(
  env?: unknown,
  clientIp: string | null = "203.0.113.10",
  server: ServerContext = { site: config.site },
): TestApp {
  const harness = makeJobsHarness(env, server),
    ctx = harness.ctx;
  const client = createTestClient(declarations, {
    ctx,
    invalidateCache,
    ...(clientIp === null ? {} : { clientIp }),
  });
  return { client, ctx, dispatch: client.dispatch, jobs: harness };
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
  app.client.clearCookies();
  const response = await call(app, "POST", "/api/login", { body: { email, password } });
  if (response.status !== 200) {
    throw new Error(`login failed with status ${response.status}`);
  }
  const session = app.client.cookieValue("corner_shop_session"),
    csrf = app.client.cookieValue("kamski_csrf");
  if (session === undefined || csrf === undefined) {
    throw new Error("login response did not set both the session and CSRF cookies");
  }
  return { cookie: `corner_shop_session=${session}`, csrf };
}

export async function directSession(app: TestApp, email: string): Promise<LoggedIn> {
  const user = app.ctx.users.find((entry) => entry.email === email);
  if (user === undefined) {
    throw new Error(`unknown seed user ${email}`);
  }
  const credential = await app.ctx.db.credentialFor(user.id);
  const { csrfSetCookie, setCookie } = await app.ctx.sessions.createSession(
    sessionDataFor(user, credential?.authVersion ?? INITIAL_AUTH_VERSION),
  );
  return {
    cookie: setCookie.split(";")[0] as string,
    csrf: (csrfSetCookie.split(";")[0] as string).slice("kamski_csrf=".length),
  };
}
