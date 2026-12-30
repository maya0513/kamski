import { describe, expect, it } from "vite-plus/test";
import {
  isApiError,
  isValidationError,
  type ApiRouteData,
  type ValidationError,
} from "./client/api-client.ts";
import { jsonResponse, makeClient, stubFetch } from "./api-client.test-helpers.ts";

const routes: ApiRouteData[] = [{ key: "POST /api/echo", method: "POST", path: "/api/echo" }];

describe("validation message localization", () => {
  const failure = {
    error: "validation_failed",
    issues: [
      {
        code: "string_too_short",
        message: "text must be at least 2 characters long",
        params: { field: "text", minLength: 2 },
        path: ["body", "text"],
      },
      {
        code: "required",
        message: "name is required",
        params: { field: "name" },
        path: ["body", "name"],
      },
      { code: "custom_code", message: "custom failure", path: ["body"] },
    ],
  };

  async function localizedIssues(options: {
    locale?: string;
    validationMessages?: {
      defaultLocale: string;
      messages: Record<string, Record<string, string>>;
      format?(locale: string, template: string, params: Record<string, string | number>): string;
    };
  }): Promise<{ message: string }[]> {
    const { fetch } = stubFetch(jsonResponse(400, failure)),
      client = makeClient(routes, { fetch, ...options });
    const error: unknown = await client.request("POST /api/echo", { body: {} }).then(
      () => null,
      (error_: unknown) => error_,
    );
    return (error as ValidationError).issues;
  }

  it("renders dictionary overrides in the page locale and falls back per code", async () => {
    const issues = await localizedIssues({
      locale: "ja",
      validationMessages: {
        defaultLocale: "en",
        messages: {
          en: { required: "{field} must be present" },
          ja: { string_too_short: "{field} は {minLength} 文字以上です" },
        },
      },
    });
    expect(issues.map((issue) => issue.message)).toEqual([
      "text は 2 文字以上です",
      "name must be present",
      "custom failure",
    ]);
  });

  it("uses the default locale when the page locale has no dictionary", async () => {
    const issues = await localizedIssues({
      locale: "fr",
      validationMessages: {
        defaultLocale: "en",
        messages: { en: { required: "{field} must be present" } },
      },
    });
    expect(issues[1]?.message).toBe("name must be present");
    expect(issues[0]?.message).toBe("text must be at least 2 characters long");
  });

  it("keeps the server messages when no dictionary is declared", async () => {
    const issues = await localizedIssues({ locale: "ja" });
    expect(issues.map((issue) => issue.message)).toEqual([
      "text must be at least 2 characters long",
      "name is required",
      "custom failure",
    ]);
  });

  it("renders through the declared format function", async () => {
    const seen: string[] = [];
    const issues = await localizedIssues({
      locale: "ja",
      validationMessages: {
        defaultLocale: "en",
        format: (locale, template, params) => {
          seen.push(locale);
          return `${template} [${String(params.field)}]`;
        },
        messages: { ja: { required: "required!" } },
      },
    });
    expect(issues[1]?.message).toBe("required! [name]");
    expect(seen).toEqual(["ja"]);
  });

  it("rejects a validation failure whose params are not a flat record", async () => {
    await Promise.all(
      [{ field: [1] }, { field: { nested: true } }, null, ["name"], "name"].map(async (params) => {
        const { fetch } = stubFetch(
            jsonResponse(400, {
              error: "validation_failed",
              issues: [{ code: "required", message: "x", params, path: [] }],
            }),
          ),
          client = makeClient(routes, { fetch });
        const error: unknown = await client.request("POST /api/echo", { body: {} }).then(
          () => null,
          (error_: unknown) => error_,
        );
        expect(isApiError(error)).toBe(true);
        expect(isValidationError(error)).toBe(false);
      }),
    );
  });
});

describe("validation issue params", () => {
  it("accepts boolean and string-array params and renders them in templates", async () => {
    const { fetch } = stubFetch(
        jsonResponse(400, {
          error: "validation_failed",
          issues: [
            {
              code: "invalid_file_type",
              message: "avatar must be a file of one of these types: image/png",
              params: { field: "avatar", types: ["image/png", "image/jpeg"] },
              path: ["body", "avatar"],
            },
            {
              code: "custom_code",
              message: "flag must be set",
              params: { field: "flag", required: true },
              path: ["body", "flag"],
            },
          ],
        }),
      ),
      client = makeClient(routes, {
        fetch,
        validationMessages: {
          defaultLocale: "en",
          messages: {
            en: {
              custom_code: "{field} required={required}",
              invalid_file_type: "{field} accepts {types}",
            },
          },
        },
      });
    const error: unknown = await client.request("POST /api/echo", { body: {} }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isValidationError(error)).toBe(true);
    expect((error as ValidationError).issues.map((issue) => issue.message)).toEqual([
      "avatar accepts image/png, image/jpeg",
      "flag required=true",
    ]);
  });
});
