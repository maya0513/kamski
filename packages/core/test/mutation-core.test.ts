import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { queueBinding } from "../src/bindings.ts";
import { normalizeClientIp } from "../src/client-ip.ts";
import { nextCronTime, parseCron } from "../src/cron.ts";
import { defineEnv, envVar, resolveEnv } from "../src/env-declaration.ts";
import {
  applyRequestId,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  responseSnapshot,
} from "../src/hooks.ts";
import {
  composeHooks,
  createJsonLogger,
  createMemoryLogger,
  createMemoryMetrics,
  defineObservability,
} from "../src/observability.ts";
import {
  DECLARED_ERROR_HEADER,
  isMultipartBody,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  raw,
  socket,
  sse,
  withResponse,
} from "../src/outputs.ts";
import { applyQueuedSetCookies, queueResponseSetCookie } from "../src/queued-cookies.ts";
import { normalizeRelativePath } from "../src/relative-path.ts";
import { matchSegments, queryRecord } from "../src/routing/match.ts";
import { parsePath, safeReturnPath, withReturnPath } from "../src/routing/path.ts";

describe("client ip boundaries", () => {
  it("canonicalizes embedded ipv4 and zero runs", () => {
    expect(normalizeClientIp("255.255.255.255")).toBe("255.255.255.255");
    expect(normalizeClientIp("1.2.3.4x")).toBeUndefined();
    expect(normalizeClientIp("x1.2.3.4")).toBeUndefined();
    expect(normalizeClientIp("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(normalizeClientIp("1:2:3:4:5:6:1.2.3.4")).toBe("1:2:3:4:5:6:102:304");
    expect(normalizeClientIp("1:2:3:4:5:6:7::")).toBe("1:2:3:4:5:6:7:0");
    expect(normalizeClientIp("2001:0:0:1:0:0:1:1")).toBe("2001::1:0:0:1:1");
    expect(normalizeClientIp("2001:0:0:1:1:1:1:1")).toBe("2001::1:1:1:1:1");
    expect(normalizeClientIp("[2001:db8::1]")).toBe("2001:db8::1");
    expect(normalizeClientIp("[2001:db8::1")).toBeUndefined();
    expect(normalizeClientIp("2001:db8::1]")).toBeUndefined();
  });
});

describe("cron boundaries", () => {
  it("names fields and honors steps and hours", () => {
    expect(() => parseCron("60 * * * *")).toThrow("minute");
    expect(() => parseCron("* 24 * * *")).toThrow("hour");
    expect(() => parseCron("* * 0 * *")).toThrow("day of month");
    expect(() => parseCron("* * * 13 *")).toThrow("month");
    expect(() => parseCron("x * * * *")).toThrow("minute");
    expect(() => parseCron("*/0 * * * *")).toThrow("step");
    expect(nextCronTime("0 9 * * *", new Date("2026-01-01T10:00:00Z")).toISOString()).toBe(
      "2026-01-02T09:00:00.000Z",
    );
    expect(nextCronTime("*/1 * * * *", new Date("2026-01-01T10:00:30Z")).toISOString()).toBe(
      "2026-01-01T10:01:00.000Z",
    );
    expect(nextCronTime("0 0 29 2 *", new Date("2027-03-01T00:00:00Z")).toISOString()).toBe(
      "2028-02-29T00:00:00.000Z",
    );
  });
});

describe("env declarations", () => {
  it("keeps kinds, bounds, and resolved undefined keys", () => {
    const declaration = defineEnv({
      COUNT: envVar.number({ max: 10, min: 1 }),
      FLAG: envVar.boolean(),
      MODE: envVar.enum(["dev", "prod"]),
      NAME: envVar.string({ minLength: 3 }),
      OPTIONAL: envVar.string({ optional: true }),
      SECRET: envVar.secret({ developmentDefault: "d".repeat(32), name: "SECRET" }),
      SITE: envVar.url(),
    });
    const resolved = resolveEnv(declaration, {
      COUNT: "1",
      FLAG: "true",
      MODE: "dev",
      NAME: "abc",
      SECRET: "s".repeat(32),
      SITE: "https://example.com",
    });
    expect(resolved).toMatchObject({ COUNT: 1, FLAG: true, MODE: "dev", NAME: "abc" });
    expect(Object.hasOwn(resolved, "OPTIONAL")).toBe(true);
    expect(resolved.OPTIONAL).toBeUndefined();
    expect(() =>
      resolveEnv(declaration, {
        COUNT: "1.55",
        FLAG: "false",
        MODE: "dev",
        NAME: "abc",
        SECRET: "s".repeat(32),
        SITE: "https://example.com",
      }),
    ).not.toThrow();
    expect(() => envVar.string({ minLength: 0 })).not.toThrow();
    expect(() => envVar.number({ max: 1, min: 1 })).not.toThrow();
    expect(() =>
      resolveEnv(defineEnv({ VALUE: envVar.number({ min: 1 }) }), { VALUE: "1" }),
    ).not.toThrow();
  });

  it("names invalid declarations and joins errors with newlines", () => {
    expect(() => defineEnv({ "1BAD": envVar.string() })).toThrow("1BAD");
    expect(() => resolveEnv(defineEnv({ A: envVar.string(), B: envVar.string() }), {})).toThrow(
      /\n/u,
    );
    expect(() =>
      resolveEnv(defineEnv({ VALUE: envVar.enum(["a", 3 as never]) }), { VALUE: "a" }),
    ).toThrow("enum");
    expect(() =>
      resolveEnv(defineEnv({ VALUE: { parse: "nope" } as never }), { VALUE: "a" }),
    ).toThrow("env var VALUE must be declared with envVar.*");
  });
});

describe("hooks and observability", () => {
  it("masks sensitive headers and urls and keeps request ids", () => {
    const request = new Request("https://example.com/path?token=abc&next=/home", {
        headers: {
          "proxy-authorization": "Basic secret",
          "x-request-id": "request-1",
          "x-safe": "visible",
        },
      }),
      snapshot = requestSnapshot(
        request,
        new URL("https://user:pass@example.com/path?token=abc&next=/home"),
      );
    expect(snapshot.requestId).toBe("request-1");
    expect(snapshot.headers.get("proxy-authorization")).toBe("[redacted]");
    expect(snapshot.headers.get("x-safe")).toBe("visible");
    expect(snapshot.url).not.toContain("pass");
    expect(snapshot.url).toContain("token=%5Bredacted%5D");
    expect(snapshot.url).toContain("next=%2Fhome");
    const plain = requestSnapshot(new Request("https://example.com/path?next=/home"));
    expect(plain.url).toBe("https://example.com/path?next=/home");
    const response = applyRequestId(new Response("ok"), snapshot);
    expect(response.headers.get("x-request-id")).toBe("request-1");
    expect(responseSnapshot(new Response("ok", { status: 500 }), snapshot).status).toBe(500);
    expect(responseSnapshot(new Response("ok"), snapshot).durationMs).toBeGreaterThanOrEqual(0);
  });

  it("notifies only declared hooks and composes observability", () => {
    const snapshot = requestSnapshot(new Request("https://example.com/")),
      calls: string[] = [];
    notifyRequest({}, { ctx: null, snapshot });
    notifyResponse({}, { ctx: null, response: new Response("ok"), snapshot });
    notifyError({}, { ctx: null, error: new Error("x"), snapshot });
    const hooks = composeHooks(undefined, {
      onError: () => calls.push("error"),
      onRequest: () => calls.push("request"),
      onResponse: () => calls.push("response"),
    });
    hooks.onRequest?.(snapshot, null);
    hooks.onResponse?.(responseSnapshot(new Response("ok"), snapshot), snapshot, null);
    hooks.onError?.(new Error("x"), snapshot, null);
    expect(calls).toEqual(["request", "response", "error"]);

    const logger = createMemoryLogger(),
      metrics = createMemoryMetrics(),
      observability = defineObservability({ logger, metrics });
    observability.onResponse?.(
      responseSnapshot(new Response("err", { status: 500 }), snapshot),
      snapshot,
      null,
    );
    expect(logger.records[0]?.level).toBe("warn");
    const labels = { method: "GET" };
    metrics.increment("hits", labels);
    labels.method = "POST";
    expect(metrics.snapshot().counters.find((sample) => sample.name === "hits")?.labels).toEqual({
      method: "GET",
    });
    const lines: string[] = [];
    createJsonLogger((line) => lines.push(line)).log({
      event: "x",
      level: "info",
      requestId: "r",
    });
    expect(lines).toEqual(['{"event":"x","level":"info","requestId":"r"}']);
  });
});

describe("outputs and cookies", () => {
  it("validates raw media types and keeps declared outputs", () => {
    expect(raw("Text/HTML; charset=utf-8").contentType).toBe("Text/HTML; charset=utf-8");
    expect(() => raw("xtext/html")).not.toThrow();
    expect(() => raw("text/htmlx")).not.toThrow();
    expect(() => raw("text/html;")).not.toThrow();
    expect(() => raw([3] as never)).toThrow("raw content type");
    const emptySchema = v.object({});
    expect(isMultipartBody(multipart(emptySchema))).toBe(true);
    expect(isMultipartBody(null)).toBe(false);
    expect(isRawOutput(raw("text/plain"))).toBe(true);
    expect(isRawOutput("text/plain")).toBe(false);
    const events = { ping: v.object({}) };
    expect(sse(events).events).toEqual(events);
    expect(isSseOutput(sse(events))).toBe(true);
    expect(isSseOutput(null)).toBe(false);
    expect(withResponse("ok", { headers: { "x-a": "1" } }).headers).toEqual({ "x-a": "1" });
    expect(isWithResponse(withResponse("ok"))).toBe(true);
    expect(isWithResponse(null)).toBe(false);
    const stringSchema = v.string();
    expect(isSocketOutput(socket({ receive: stringSchema, send: stringSchema }))).toBe(true);
    expect(isSocketOutput(null)).toBe(false);
    expect(DECLARED_ERROR_HEADER).toBe("x-kamski-declared-error");
    expect(queueBinding({ QUEUE: { send: async () => undefined } }, "QUEUE")).toBeDefined();
    expect(() => queueBinding({}, "QUEUE")).toThrow("queue");
  });

  it("preserves existing and queued set-cookie headers", () => {
    const request = new Request("https://example.com/");
    queueResponseSetCookie(request, "a=1; Path=/");
    const headers = new Headers();
    headers.append("set-cookie", "existing=1; Path=/");
    const response = applyQueuedSetCookies(request, new Response("ok", { headers }));
    expect(response.headers.getSetCookie()).toEqual(["existing=1; Path=/", "a=1; Path=/"]);
    const plain = new Response("ok");
    expect(applyQueuedSetCookies(new Request("https://example.com/"), plain)).toBe(plain);
  });
});

describe("paths", () => {
  it("normalizes relative paths and route segments", () => {
    expect(normalizeRelativePath("dir", "a/b")).toBe("a/b");
    expect(() => normalizeRelativePath("dir", "")).toThrow("must not be empty");
    expect(() => normalizeRelativePath("dir", "C:/x")).toThrow("relative path");
    expect(() => normalizeRelativePath("dir", "aC:/x")).not.toThrow();
    expect(matchSegments(parsePath("/blog/[slug]"), ["blog", "hello world"])).toEqual({
      slug: "hello world",
    });
    expect(matchSegments(parsePath("/blog/[slug]"), ["blog", "a\u0000b"])).toBeNull();
    expect(queryRecord(new URL("https://example.com/?a=1&a=2"))).toEqual({ a: "1" });
    expect(() => parsePath("/[1bad]")).toThrow("param");
    expect(() => parsePath("/[slug")).toThrow("segment");
    expect(safeReturnPath("/next", "/")).toBe("/next");
    expect(() => safeReturnPath("//evil.example", "https://evil.example")).toThrow("fallback");
    expect(withReturnPath("/login", "/next?x=1")).toBe("/login?next=%2Fnext%3Fx%3D1");
  });
});

describe("mutation anchors", () => {
  it("anchors bindings, env kinds, hooks, outputs, and paths", () => {
    expect(() => queueBinding({}, "QUEUE")).toThrow("queue binding");
    expect(envVar.string().kind).toBe("string");
    expect(envVar.number().kind).toBe("number");
    expect(envVar.boolean().kind).toBe("boolean");
    expect(envVar.url().kind).toBe("url");
    expect(envVar.enum(["a"]).kind).toBe("enum");
    const snapshot = requestSnapshot(
      new Request("https://example.com/path?next=/home", {
        headers: { "x-request-id": "request-2" },
      }),
    );
    expect(snapshot.headers.get("x-request-id")).toBe("request-2");
    expect(snapshot.url).toBe("https://example.com/path?next=/home");
    expect(() => raw(["text/plain", "TEXT/PLAIN; charset=utf-8"])).toThrow("repeat");
    expect(() => raw(["text/plain", "text/plain; charset=utf-8"])).toThrow("repeat");
    expect(normalizeClientIp("0:0:0:0:0:ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(normalizeClientIp("1:0:0:0:0:ffff:1.2.3.4")).toBe("1::ffff:102:304");
  });
});

describe("mutation selection anchors", () => {
  it("anchors masking, outputs, cookies, and paths", () => {
    const request = new Request("https://example.com/path?next=/home");
    expect(
      requestSnapshot(request, new URL("https://user@example.com/path?next=/home")).url,
    ).not.toContain("user@");
    const request2 = new Request("https://example.com/path?next=/home");
    expect(
      requestSnapshot(request2, new URL("https://:pass@example.com/path?next=/home")).url,
    ).not.toContain("pass");
    expect(isMultipartBody(() => true)).toBe(false);
    expect(isRawOutput(() => true)).toBe(false);
    expect(isSseOutput(() => true)).toBe(false);
    expect(isWithResponse(() => true)).toBe(false);
    expect(isSocketOutput(() => true)).toBe(false);
    expect(() => raw(["text/plain", 3] as never)).toThrow("raw content type");
    expect(() => parsePath("/[slug]x")).toThrow();
    expect(() => safeReturnPath("/next", "https://evil.example")).toThrow("fallback");
  });
});
