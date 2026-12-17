import { describe, expect, it } from "vite-plus/test";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

interface OriginCase {
  expected: boolean;
  headers: Record<string, string>;
  name: string;
  url?: string;
}

const cases: OriginCase[] = [
  { expected: true, headers: {}, name: "no origin header" },
  { expected: true, headers: { origin: "http://localhost" }, name: "matching origin" },
  { expected: false, headers: { origin: "https://evil.example" }, name: "cross origin" },
  { expected: false, headers: { origin: "null" }, name: "serialized null origin" },
  { expected: false, headers: { origin: "not a url" }, name: "unparsable origin" },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://EXAMPLE.COM" },
    name: "uppercase origin host",
    url: "http://internal/",
  },
  {
    expected: false,
    headers: { host: "EXAMPLE.COM", origin: "http://example.com" },
    name: "uppercase host header",
    url: "http://internal/",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://example.com:80" },
    name: "explicit default port in origin",
    url: "http://internal/",
  },
  {
    expected: false,
    headers: { host: "example.com:80", origin: "http://example.com:80" },
    name: "explicit default port in origin and host header",
    url: "http://internal/",
  },
  {
    expected: false,
    headers: { host: "user@example.com", origin: "http://user@example.com" },
    name: "userinfo in origin and host header",
    url: "http://internal/",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://user@example.com" },
    name: "userinfo in origin only",
    url: "http://internal/",
  },
  {
    expected: false,
    headers: { host: "example.com:bad", origin: "http://example.com:bad" },
    name: "invalid port in origin and host header",
    url: "http://internal/",
  },
  {
    expected: true,
    headers: { origin: "http://example.com" },
    name: "userinfo in request url without a host header",
    url: "http://user@example.com/",
  },
  {
    expected: false,
    headers: { host: "example.com", origin: "http://example.com." },
    name: "trailing dot origin host",
    url: "http://internal/",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "ftp://example.com" },
    name: "non-http origin scheme",
    url: "http://internal/",
  },
  {
    expected: false,
    headers: { host: "example.com", origin: "//example.com" },
    name: "scheme-relative origin",
    url: "http://internal/",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://example.com/path?x=1#y" },
    name: "origin with path query and fragment",
    url: "http://internal/",
  },
];

describe("csrf origin characterization", () => {
  it("matches the recorded origin outcomes", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const token = await sessions.issueCsrfToken(created.session.id);
    const sessionReq = sessions.sessionRequirement();
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const outcomes = await Promise.all(
      cases.map(async (originCase) => {
        const headers = { cookie: pair, "x-csrf-token": token, ...originCase.headers },
          request =
            originCase.name === "userinfo in request url without a host header"
              ? ({ headers: new Headers(headers), url: originCase.url } as Request)
              : new Request(originCase.url ?? "http://localhost/", {
                  headers,
                  method: "POST",
                });
        const result = await csrfReq.resolve(request, null, [session.value]);
        return [originCase.name, result.ok] as const;
      }),
    );
    expect(outcomes).toEqual(cases.map((originCase) => [originCase.name, originCase.expected]));
  });
});
