import {
  createJobsHarness,
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import { currentPageCacheStore } from "#kamski/page-cache";
import adminInvalidate from "../endpoints/admin-invalidate.ts";
import adminAudit from "../endpoints/admin-audit.ts";
import adminAuditExport from "../endpoints/admin-audit-export.ts";
import adminJobs from "../endpoints/admin-jobs.ts";
import mockOauthAuthorize from "../endpoints/mock-oauth-authorize.ts";
import oauthAuthorize from "../endpoints/oauth-authorize.ts";
import oauthCallback from "../endpoints/oauth-callback.ts";
import passkeyAuthenticateOptions from "../endpoints/passkey-authenticate-options.ts";
import passkeyAuthenticateVerify from "../endpoints/passkey-authenticate-verify.ts";
import passkeyRegisterOptions from "../endpoints/passkey-register-options.ts";
import passkeyRegisterVerify from "../endpoints/passkey-register-verify.ts";
import adminStats from "../endpoints/admin-stats.ts";
import auditList from "../endpoints/audit-list.ts";
import health from "../endpoints/health.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import me from "../endpoints/me.ts";
import profile from "../endpoints/profile.ts";
import recordDetail from "../endpoints/record-detail.ts";
import records from "../endpoints/records.ts";
import recordDelete from "../endpoints/record-delete.ts";
import recordReplace from "../endpoints/record-replace.ts";
import recordStatus from "../endpoints/record-status.ts";
import recordUpdate from "../endpoints/record-update.ts";
import userRole from "../endpoints/user-role.ts";
import { resolveSite } from "@kamski-js/backend";
import config from "../kamski.config.ts";
import serverDeclaration2, { createCtx, type AppCtx, type BaseCtx } from "../kamski.server.ts";
import { jobs } from "../server/jobs.ts";
import { testPlatform } from "../server/env.ts";
const hooks = serverDeclaration2.hooks as NonNullable<typeof serverDeclaration2.hooks>;

const declarations = [
  health,
  records,
  recordDetail,
  recordStatus,
  recordReplace,
  recordUpdate,
  recordDelete,
  login,
  logout,
  me,
  profile,
  auditList,
  adminStats,
  adminAudit,
  adminAuditExport,
  userRole,
  adminInvalidate,
  adminJobs,
  oauthAuthorize,
  oauthCallback,
  mockOauthAuthorize,
  passkeyRegisterOptions,
  passkeyRegisterVerify,
  passkeyAuthenticateOptions,
  passkeyAuthenticateVerify,
];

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
  } = {},
): BaseCtx {
  const platform = testPlatform(env, {
    bindings: options.bindings,
    production: options.production,
    site:
      options.site === undefined && !("site" in options)
        ? resolveSite(config, { ORIGIN: "http://localhost:5173" })
        : options.site,
  });
  return { ...createCtx(platform), bindings: platform.bindings, env: platform.env };
}

function makeJobsHarness(env: Record<string, string | undefined> = {}) {
  return createJobsHarness({ createCtx: () => makeCtx(env), jobs });
}

async function invalidateCache(tags: readonly string[]): Promise<void> {
  await currentPageCacheStore().invalidateTags(tags);
}

export function makeApp(env: Record<string, string | undefined> = {}): TestApp {
  const harness = makeJobsHarness(env),
    ctx = harness.ctx;
  const client = createTestClient(declarations, {
    clientIp: "203.0.113.10",
    ctx,
    hooks,
    invalidateCache,
  });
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
  const session = app.client.cookieValue("__Host-admin_console_session"),
    csrf = app.client.cookieValue("__Host-kamski_csrf");
  if (session === undefined || csrf === undefined) {
    throw new Error("login response did not set both the session and CSRF cookies");
  }
  return { cookie: `__Host-admin_console_session=${session}`, csrf };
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
    version: user.authVersion,
  });
  return {
    cookie: setCookie.split(";")[0] as string,
    csrf: (csrfSetCookie.split(";")[0] as string).slice("__Host-kamski_csrf=".length),
  };
}
