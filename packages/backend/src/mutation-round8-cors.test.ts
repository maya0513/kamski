import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  applyCorsActualHeaders,
  corsPreflightResponse,
  isCorsPreflight,
} from "./endpoints/cors.ts";

const PARTNER = "https://partner.example";

function endpoint(cors: Record<string, unknown> = {}, input: Record<string, unknown> = {}): never {
  return {
    access: { kind: "public" },
    cors: {
      credentials: false,
      exposeHeaders: [],
      maxAge: undefined,
      origins: [PARTNER],
      ...cors,
    },
    idempotency: undefined,
    input,
  } as never;
}

function entry(ep: never, method = "GET"): never {
  return { auth: "public", endpoint: ep, method, path: "/x", segments: [] } as never;
}

function preflight(headers: Record<string, string>, method = "OPTIONS"): Request {
  return new Request("http://localhost/x", { headers, method });
}

describe("cors actual response headers", () => {
  it("joins exposed headers and omits the header when none are exposed", () => {
    const request = preflight({ origin: PARTNER }, "GET"),
      exposed = new Headers();
    applyCorsActualHeaders(
      exposed,
      endpoint({ exposeHeaders: ["x-total-count", "x-request-id"] }),
      request,
    );
    expect(exposed.get("access-control-expose-headers")).toBe("x-total-count, x-request-id");
    expect(exposed.get("access-control-allow-origin")).toBe(PARTNER);
    expect(exposed.get("vary")).toBe("Origin");

    const plain = new Headers();
    applyCorsActualHeaders(plain, endpoint(), request);
    expect(plain.get("access-control-expose-headers")).toBeNull();
  });

  it("merges Vary case-insensitively without duplicating Origin", () => {
    const request = preflight({ origin: PARTNER }, "GET"),
      lower = new Headers({ vary: "origin" });
    applyCorsActualHeaders(lower, endpoint(), request);
    expect(lower.get("vary")).toBe("origin");

    const other = new Headers({ vary: "Accept-Encoding" });
    applyCorsActualHeaders(other, endpoint(), request);
    expect(other.get("vary")).toBe("Accept-Encoding, Origin");
  });
});

describe("cors preflight detection", () => {
  it("requires OPTIONS with both Origin and the request method header", () => {
    const both = { "access-control-request-method": "GET", origin: PARTNER };
    expect(isCorsPreflight(preflight(both))).toBe(true);
    expect(isCorsPreflight(preflight({ origin: PARTNER }))).toBe(false);
    expect(isCorsPreflight(preflight({ "access-control-request-method": "GET" }))).toBe(false);
    expect(isCorsPreflight(preflight(both, "GET"))).toBe(false);
    expect(isCorsPreflight(preflight({}))).toBe(false);
  });
});

describe("cors preflight responses", () => {
  it("answers safelisted requested headers with the exact headers", () => {
    const ep = endpoint({ credentials: true, maxAge: 600 }),
      response = corsPreflightResponse(
        [entry(ep)],
        preflight({
          "access-control-request-headers": "accept, accept-language, content-language",
          "access-control-request-method": "GET",
          origin: PARTNER,
        }),
      );
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toEqual({
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "x-kamski-transport",
      "access-control-allow-methods": "GET",
      "access-control-allow-origin": PARTNER,
      "access-control-max-age": "600",
      vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
      "x-content-type-options": "nosniff",
    });
  });

  it("refuses when any requested header is not allowed", () => {
    const ep = endpoint({}, { headers: v.object({ "x-allowed": v.string() }) });
    for (const requested of ["x-allowed, x-denied", "x-denied, x-allowed", "x-denied"]) {
      const response = corsPreflightResponse(
        [entry(ep)],
        preflight({
          "access-control-request-headers": requested,
          "access-control-request-method": "GET",
          origin: PARTNER,
        }),
      );
      expect(response.status).toBe(403);
    }
    const allowed = corsPreflightResponse(
      [entry(ep)],
      preflight({
        "access-control-request-headers": "x-allowed, accept-language",
        "access-control-request-method": "GET",
        origin: PARTNER,
      }),
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-headers")).toBe(
      "x-allowed, x-kamski-transport",
    );
  });

  it("ignores empty entries in the requested headers list", () => {
    const ep = endpoint({}, { headers: v.object({ "x-allowed": v.string() }) });
    for (const requested of ["x-allowed, , ", ", ,", ""]) {
      const response = corsPreflightResponse(
        [entry(ep)],
        preflight({
          "access-control-request-headers": requested,
          "access-control-request-method": "GET",
          origin: PARTNER,
        }),
      );
      expect(response.status).toBe(204);
    }
  });

  it("answers a forbidden preflight with the exact body and headers", async () => {
    const response = corsPreflightResponse(
      [entry(endpoint())],
      preflight({
        "access-control-request-method": "GET",
        origin: "https://other.example",
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "cors_forbidden" });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("vary")).toBe(
      "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
