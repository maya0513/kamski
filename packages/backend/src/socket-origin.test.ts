import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, dispatchSocket, routeEntries, socket } from "./index.ts";
import { fakeTransport } from "./socket.test-helpers.ts";

const echo = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: socket({ receive: v.string(), send: v.string() }),
    path: "/api/echo",
  },
  async () => {},
);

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
    url: "http://internal/api/echo",
  },
  {
    expected: false,
    headers: { host: "EXAMPLE.COM", origin: "http://example.com" },
    name: "uppercase host header",
    url: "http://internal/api/echo",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://example.com:80" },
    name: "explicit default port in origin",
    url: "http://internal/api/echo",
  },
  {
    expected: false,
    headers: { host: "example.com:80", origin: "http://example.com:80" },
    name: "explicit default port in origin and host header",
    url: "http://internal/api/echo",
  },
  {
    expected: false,
    headers: { host: "user@example.com", origin: "http://user@example.com" },
    name: "userinfo in origin and host header",
    url: "http://internal/api/echo",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://user@example.com" },
    name: "userinfo in origin only",
    url: "http://internal/api/echo",
  },
  {
    expected: false,
    headers: { host: "example.com:bad", origin: "http://example.com:bad" },
    name: "invalid port in origin and host header",
    url: "http://internal/api/echo",
  },
  {
    expected: true,
    headers: { origin: "http://example.com" },
    name: "userinfo in request url without a host header",
    url: "http://user@example.com/api/echo",
  },
  {
    expected: false,
    headers: { host: "example.com", origin: "http://example.com." },
    name: "trailing dot origin host",
    url: "http://internal/api/echo",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "ftp://example.com" },
    name: "non-http origin scheme",
    url: "http://internal/api/echo",
  },
  {
    expected: false,
    headers: { host: "example.com", origin: "//example.com" },
    name: "scheme-relative origin",
    url: "http://internal/api/echo",
  },
  {
    expected: true,
    headers: { host: "example.com", origin: "http://example.com/path?x=1#y" },
    name: "origin with path query and fragment",
    url: "http://internal/api/echo",
  },
];

describe("socket origin characterization", () => {
  it("matches the recorded origin outcomes", async () => {
    const outcomes = await Promise.all(
      cases.map(async (originCase) => {
        const request =
          originCase.name === "userinfo in request url without a host header"
            ? ({
                headers: new Headers(originCase.headers),
                method: "GET",
                url: originCase.url,
              } as Request)
            : new Request(originCase.url ?? "http://localhost/api/echo", {
                headers: originCase.headers,
              });
        const result = await dispatchSocket(routeEntries([echo]), request, {
          ctx: {},
          transport: fakeTransport().transport,
        });
        return [originCase.name, result !== null && "accepted" in result] as const;
      }),
    );
    expect(outcomes).toEqual(cases.map((originCase) => [originCase.name, originCase.expected]));
  });
});
