import {
  createApiError,
  createDeclaredApiError,
  createValidationError,
  isValidationFailure,
  type ValidationFailure,
  type ValidationIssue,
  type ValidationIssueParams,
} from "./api-error.ts";
import type { ApiRouteData } from "./api-routes.ts";

export interface ValidationMessages {
  defaultLocale: string;
  format?(locale: string, template: string, params: ValidationIssueParams): string;
  messages: Record<string, Record<string, string>>;
}

function renderParam(value: string | number | boolean | readonly string[] | undefined): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  return JSON.stringify(value);
}

function localizeIssues(
  failure: ValidationFailure,
  locale: string | undefined,
  validationMessages: ValidationMessages | undefined,
): ValidationIssue[] {
  if (validationMessages === undefined) {
    return failure.issues;
  }
  const pageLocale =
      locale ??
      (typeof document === "undefined" ? undefined : document.documentElement.lang || undefined),
    dictionary =
      (pageLocale === undefined ? undefined : validationMessages.messages[pageLocale]) ??
      validationMessages.messages[validationMessages.defaultLocale],
    fallback = validationMessages.messages[validationMessages.defaultLocale];
  return failure.issues.map((issue) => {
    const template = dictionary?.[issue.code] ?? fallback?.[issue.code];
    if (template === undefined) {
      return issue;
    }
    const params = issue.params ?? {},
      message =
        validationMessages.format === undefined
          ? template.replaceAll(/\{(?<name>[A-Za-z0-9_]+)\}/gu, (whole, name: string) =>
              Object.hasOwn(params, name) ? renderParam(params[name]) : whole,
            )
          : validationMessages.format(
              pageLocale ?? validationMessages.defaultLocale,
              template,
              params,
            );
    return { ...issue, message };
  });
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") {
    return undefined;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json")) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

function declaredHeaders(args: {
  body: unknown;
  declarations: readonly { name: string; required?: boolean | undefined }[] | undefined;
  response: Response;
  route: ApiRouteData;
}): Record<string, string | undefined> {
  const { body, declarations, response, route } = args,
    headers: Record<string, string | undefined> = {};
  for (const declaration of declarations ?? []) {
    const name = declaration.name.toLowerCase();
    if (name !== "set-cookie") {
      const value = response.headers.get(name);
      if (value === null && declaration.required === true) {
        throw createApiError(
          response.status,
          body,
          `api response for ${route.key} is missing the required header "${name}": declare it in the endpoint response headers and exposeHeaders for cross-origin calls`,
        );
      }
      headers[name] = value ?? undefined;
    }
  }
  if (route.idempotency === true && response.headers.get("idempotency-replayed") === "true") {
    headers["idempotency-replayed"] = "true";
  }
  return headers;
}

export async function apiResponse(
  route: ApiRouteData,
  response: Response,
  options: { locale?: string | undefined; validationMessages?: ValidationMessages | undefined },
): Promise<{ body: unknown; headers: Record<string, string | undefined> }> {
  const isHead = route.method === "HEAD";
  if (response.ok) {
    const body = isHead ? undefined : await readBody(response);
    if (route.noContent === true && body !== undefined) {
      throw createApiError(
        response.status,
        body,
        `api response for ${route.key} carries a body against its no-content declaration`,
      );
    }
    return {
      body: route.noContent === true ? undefined : body,
      headers: declaredHeaders({ body, declarations: route.responseHeaders, response, route }),
    };
  }
  const rawBody = isHead ? undefined : await readBody(response),
    body = rawBody === undefined ? null : rawBody,
    declared =
      response.headers.get("x-kamski-declared-error") === "1" &&
      (route.errorStatuses?.includes(response.status) ?? false);
  if (declared) {
    const headers = declaredHeaders({
      body,
      declarations: route.errorHeaders?.[response.status],
      response,
      route,
    });
    throw createDeclaredApiError(route.key, response.status, body, headers);
  }
  if (response.status === 400 && isValidationFailure(body)) {
    const issues = localizeIssues(body, options.locale, options.validationMessages);
    throw createValidationError(issues, { ...body, issues });
  }
  throw createApiError(response.status, body);
}
