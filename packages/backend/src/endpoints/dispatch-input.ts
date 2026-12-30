import {
  applyQueuedSetCookies,
  applyRequestId,
  arrayFieldKeys,
  queryRecord,
  withMutatedHeaders,
} from "@kamski-js/core/internal";
import { isMultipartBody, type RequestSnapshot } from "@kamski-js/core";
import type { Issue } from "@kamski-js/validation";
import type { Endpoint } from "./endpoint.ts";
import type { MatchedEntry } from "./dispatch-index.ts";
import { declarationState } from "./declaration-state.ts";
import { validationFailedResponse } from "./dispatch-shared.ts";
import { parseBodyBytes, parseWebhookBytes } from "./body.ts";
import { applyCorsActualHeaders } from "./cors.ts";

interface ValidatedInput {
  body?: unknown;
  headers: unknown;
  params: unknown;
  query: unknown;
}

export async function validatedInput(
  endpoint: Endpoint,
  params: Record<string, string | string[]>,
  request: Request,
  bodyBytes: Uint8Array | null,
  maxBodyBytes: number,
  formNavigation = false,
): Promise<{ response: Response } | { value: ValidatedInput }> {
  const issues: Issue[] = [];
  const value: ValidatedInput = { headers: {}, params: {}, query: {} };
  const positions = [
    ["params", endpoint.input?.params, params],
    [
      "query",
      endpoint.input?.query,
      queryRecord(new URL(request.url).search, declarationState(endpoint).queryArrayKeys),
    ],
    ["headers", endpoint.input?.headers, headerRecord(endpoint, request)],
  ] as const;
  for (const [name, schema, raw] of positions) {
    if (schema === undefined) {
      continue;
    }
    const result = schema.runAt(raw, [name]);
    if (result.ok) {
      value[name] = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  const body = endpoint.input?.body;
  if (body !== undefined && bodyBytes !== null) {
    const arrayKeys = isMultipartBody(body)
      ? arrayFieldKeys(body.schema)
      : declarationState(endpoint).bodyArrayKeys;
    const outcome =
      endpoint.webhook === undefined
        ? await parseBodyBytes(body, bodyBytes, request, {
            arrayKeys,
            formNavigation,
            maxBodyBytes,
          })
        : parseWebhookBytes(body as never, bodyBytes, request, {
            arrayKeys,
            maxBodyBytes,
            webhook: endpoint.webhook,
          });
    if (outcome.response !== null) {
      return { response: outcome.response };
    }
    if (outcome.issues.length > 0) {
      issues.push(...outcome.issues);
    } else {
      value.body = outcome.value;
    }
  }
  if (issues.length > 0) {
    return { response: validationFailedResponse(issues.slice(0, 100)) };
  }
  return { value };
}

function headerRecord(endpoint: Endpoint, request: Request): Record<string, string> {
  const record: Record<string, string> = {};
  for (const name of declarationState(endpoint).headerNames) {
    const value = request.headers.get(name);
    if (value !== null) {
      record[name] = value;
    }
  }
  return record;
}

export function stampResponse(
  response: Response,
  request: Request,
  state: { snapshot: RequestSnapshot | null },
  matched: MatchedEntry[],
): Response {
  let stamped = applyQueuedSetCookies(request, response);
  const endpoint = matched.find((match) => match.entry.method === request.method)?.entry.endpoint;
  const mutate = (headers: Headers): void => {
    if (!headers.has("x-content-type-options")) {
      headers.set("x-content-type-options", "nosniff");
    }
    if (
      endpoint !== undefined &&
      declarationState(endpoint).sessionIndex >= 0 &&
      !headers.has("cache-control")
    ) {
      headers.set("cache-control", "no-store");
    }
    if (endpoint !== undefined) {
      applyCorsActualHeaders(headers, endpoint, request);
    }
  };
  stamped = withMutatedHeaders(stamped, mutate);
  if (state.snapshot !== null) {
    stamped = applyRequestId(stamped, state.snapshot);
  }
  return stamped;
}
