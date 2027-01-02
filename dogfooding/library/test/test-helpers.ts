import {
  createJobsHarness,
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import { currentPageCacheStore } from "#kamski/page-cache";
import authors from "../endpoints/authors.ts";
import bookDetail from "../endpoints/book-detail.ts";
import books from "../endpoints/books.ts";
import borrow from "../endpoints/borrow.ts";
import cacheInvalidate from "../endpoints/cache-invalidate.ts";
import categories from "../endpoints/categories.ts";
import desk from "../endpoints/desk.ts";
import health from "../endpoints/health.ts";
import loanLost from "../endpoints/loan-lost.ts";
import loanRenew from "../endpoints/loan-renew.ts";
import loanReturn from "../endpoints/loan-return.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import me from "../endpoints/me.ts";
import myLoans from "../endpoints/my-loans.ts";
import myReservations from "../endpoints/my-reservations.ts";
import overdueNotices from "../endpoints/overdue-notices.ts";
import reservationCancel from "../endpoints/reservation-cancel.ts";
import reserve from "../endpoints/reserve.ts";
import config from "../kamski.config.ts";
import { createCtx, hooks, type AppCtx, type BaseCtx } from "../kamski.server.ts";
import { books as catalogBooks } from "../server/data.ts";
import { jobs } from "../server/jobs.ts";
import { testPlatform } from "../server/env.ts";

const declarations = [
  health,
  books,
  bookDetail,
  authors,
  categories,
  login,
  logout,
  me,
  myLoans,
  myReservations,
  borrow,
  reserve,
  loanReturn,
  loanRenew,
  loanLost,
  reservationCancel,
  desk,
  cacheInvalidate,
  overdueNotices,
];

export const FIXED_TODAY = "2026-12-13";

export function bookBySlug(slug: string) {
  const found = catalogBooks.find((entry) => entry.slug === slug);
  if (found === undefined) {
    throw new Error(`unknown book ${slug}`);
  }
  return found;
}

export interface TestApp {
  client: TestClient;
  ctx: AppCtx;
  dispatch(request: Request): Promise<Response>;
  jobs: ReturnType<typeof makeJobsHarness>;
}

export function makeCtx(
  env: Record<string, string | undefined> = {},
  options: {
    bindings?: Record<string, unknown>;
    production?: boolean;
    site?: string | undefined;
    today?: string | null | undefined;
  } = {},
): BaseCtx {
  const platform = testPlatform(env, {
    bindings: options.bindings,
    production: options.production,
    site: options.site === undefined && !("site" in options) ? config.site : options.site,
  });
  return {
    ...createCtx(platform, options.today === null ? undefined : (options.today ?? FIXED_TODAY)),
    bindings: platform.bindings,
    env: platform.env,
  };
}

function makeJobsHarness(today: string | undefined, env: Record<string, string | undefined> = {}) {
  return createJobsHarness({
    createCtx: () => makeCtx(env, { today }),
    jobs,
    queue: "declared",
  });
}

async function invalidateCache(tags: readonly string[]): Promise<void> {
  await currentPageCacheStore().invalidateTags(tags);
}

export function makeApp(
  today: string | undefined = FIXED_TODAY,
  env: Record<string, string | undefined> = {},
): TestApp {
  const harness = makeJobsHarness(today, env),
    ctx = harness.ctx;
  const client = createTestClient(declarations, { clientIp: "203.0.113.10", ctx, hooks, invalidateCache });
  return { client, ctx: ctx as AppCtx, dispatch: client.dispatch, jobs: harness };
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
  const session = app.client.cookieValue("library_session"),
    csrf = app.client.cookieValue("kamski_csrf");
  if (session === undefined || csrf === undefined) {
    throw new Error("login response did not set both the session and CSRF cookies");
  }
  return { cookie: `library_session=${session}`, csrf };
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
    cookie: (setCookie.split(";")[0] as string).trim(),
    csrf: (csrfSetCookie.split(";")[0] as string).slice("kamski_csrf=".length),
  };
}
