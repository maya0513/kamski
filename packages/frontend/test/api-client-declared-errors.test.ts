import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  ApiError,
  createApiClient,
  DeclaredApiError,
  ValidationError,
  type ApiCallErrors,
  type ApiRouteData,
} from "../src/client/api-client.ts";
import { makeClient, stubFetch } from "./api-client-helpers.ts";

function markedResponse(status: number, body: string, contentType = "application/json"): Response {
  return new Response(body, {
    headers: { "content-type": contentType, "x-kamski-declared-error": "1" },
    status,
  });
}

describe("createApiClient declared errors", () => {
  const declaredRoutes: ApiRouteData[] = [
    {
      errorStatuses: [401, 404, 429],
      key: "POST /api/login",
      method: "POST",
      path: "/api/login",
      rawErrorStatuses: [404],
    },
    { key: "GET /api/health", method: "GET", path: "/api/health" },
  ];

  async function failureOf(response: Response, key = "POST /api/login"): Promise<unknown> {
    const { fetch } = stubFetch(response),
      client = makeClient(declaredRoutes, { fetch });
    return client.request(key).then(
      () => null,
      (error: unknown) => error,
    );
  }

  it("throws a DeclaredApiError for a marked declared error response", async () => {
    const error = await failureOf(
      markedResponse(401, JSON.stringify({ error: "invalid_credentials" })),
    );
    expect(error).toBeInstanceOf(DeclaredApiError);
    expect(error).toBeInstanceOf(ApiError);
    const declared = error as DeclaredApiError;
    expect(declared.name).toBe("DeclaredApiError");
    expect(declared.key).toBe("POST /api/login");
    expect(declared.status).toBe(401);
    expect(declared.body).toEqual({ error: "invalid_credentials" });
    const empty = await failureOf(markedResponse(429, ""));
    expect((empty as DeclaredApiError).body).toBeNull();
    const rawError = await failureOf(markedResponse(404, "<svg/>", "image/svg+xml"));
    expect((rawError as DeclaredApiError).body).toBe("<svg/>");
  });

  it("keeps framework and unmarked failures as plain ApiError or ValidationError", async () => {
    const unmarked = await failureOf(Response.json({ error: "unauthorized" }, { status: 401 }));
    expect(unmarked).toBeInstanceOf(ApiError);
    expect(unmarked).not.toBeInstanceOf(DeclaredApiError);
    const undeclaredRoute = await failureOf(
      markedResponse(401, JSON.stringify({ error: "unauthorized" })),
      "GET /api/health",
    );
    expect(undeclaredRoute).not.toBeInstanceOf(DeclaredApiError);
    const undeclaredStatus = await failureOf(
      markedResponse(403, JSON.stringify({ error: "forbidden" })),
    );
    expect(undeclaredStatus).not.toBeInstanceOf(DeclaredApiError);
    const validation = await failureOf(
      Response.json(
        {
          error: "validation_failed",
          issues: [{ code: "too_short", message: "short", path: ["body", "text"] }],
        },
        { status: 400 },
      ),
    );
    expect(validation).toBeInstanceOf(ValidationError);
    const declaredValidationShape = await failureOf(
      markedResponse(401, JSON.stringify({ error: "validation_failed", issues: [] })),
    );
    expect(declaredValidationShape).toBeInstanceOf(DeclaredApiError);
  });

  it("narrows declared errors by endpoint key", async () => {
    const { fetch } = stubFetch(markedResponse(429, JSON.stringify({ error: "rate_limited" }))),
      client = createApiClient<{
        "GET /api/health": {
          readonly __types?: {
            errors: Record<string, never>;
            input: Record<string, never>;
            output: { ok: boolean };
          };
        };
        "POST /api/login": {
          readonly __types?: {
            errors: {
              401: { readonly _output?: { error: "invalid_credentials" } };
              429: {
                description: string;
                schema: { readonly _output?: { error: "rate_limited" } };
              };
              404: { readonly contentTypes: readonly string[] };
            };
            input: Record<string, never>;
            output: { name: string };
          };
        };
      }>(declaredRoutes, { fetch });
    const error: unknown = await client.request("POST /api/login").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(client.isDeclaredError("POST /api/login", error)).toBe(true);
    expect(client.isDeclaredError("GET /api/health", error)).toBe(false);
    expect(client.isDeclaredError("POST /api/login", new Error("boom"))).toBe(false);
    expect(() => client.isDeclaredError("GET /nope" as never, error)).toThrow(
      "unknown endpoint key",
    );
    if (client.isDeclaredError("POST /api/login", error)) {
      expectTypeOf(error).toEqualTypeOf<
        | DeclaredApiError<401, { error: "invalid_credentials" }>
        | DeclaredApiError<404, string>
        | DeclaredApiError<429, { error: "rate_limited" }>
      >();
      if (error.status === 429) {
        expectTypeOf(error.body).toEqualTypeOf<{ error: "rate_limited" }>();
        expect(error.body.error).toBe("rate_limited");
      } else {
        throw new Error("expected the 429 declared error");
      }
    } else {
      throw new Error("expected a declared error");
    }
    type LoginErrors = ApiCallErrors<{
      readonly __types?: { errors: { 401: { readonly _output?: { error: "x" } } } };
    }>;
    expectTypeOf<LoginErrors>().toEqualTypeOf<DeclaredApiError<401, { error: "x" }>>();
  });
});
