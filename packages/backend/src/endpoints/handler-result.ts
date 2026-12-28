import { isWithResponse, type RawOutput, type SseOutput } from "@kamski-js/core";
import type { Endpoint } from "./endpoint.ts";
import { declarationState } from "./declaration-state.ts";
import { csvValueResponse, declaredResponse } from "./declared-response.ts";
import { json } from "./json.ts";
import { mediaEssence } from "./body.ts";
import { typedSseResponse, type SseEventValidationError } from "../sse.ts";

export function responseValidationFailed(): Response {
  return json(500, { error: "response_validation_failed" });
}

function suppliedHeadersValid(
  endpoint: Endpoint,
  headers: Record<string, string>,
  setCookies: readonly string[],
): boolean {
  const declared = endpoint.responseHeaders ?? {};
  for (const [name, value] of Object.entries(headers)) {
    if (!Object.hasOwn(declared, name.toLowerCase())) {
      return false;
    }
    if (/[\r\n]/u.test(value)) {
      return false;
    }
  }
  for (const [name, declaration] of Object.entries(declared)) {
    if (
      declaration.required &&
      !Object.keys(headers).some((supplied) => supplied.toLowerCase() === name)
    ) {
      return false;
    }
  }
  return setCookies.every((cookie) => !/[\r\n]/u.test(cookie));
}

function attachSupplied(
  response: Response,
  headers: Record<string, string>,
  setCookies: readonly string[],
): Response {
  const attached = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) {
    attached.headers.set(name, value);
  }
  for (const cookie of setCookies) {
    attached.headers.append("set-cookie", cookie);
  }
  return attached;
}

export interface HandlerResultOptions {
  notifyInvalidEvent: (error: SseEventValidationError) => void;
}

export async function handlerResultResponse(
  endpoint: Endpoint,
  result: unknown,
  options: HandlerResultOptions,
): Promise<Response> {
  const kind = declarationState(endpoint).outputKind;
  if (result instanceof Response) {
    return directResponse(endpoint, result, kind);
  }
  let value = result;
  let headers: Record<string, string> = {};
  let setCookies: readonly string[] = [];
  if (isWithResponse(result)) {
    value = result.value;
    headers = result.headers;
    setCookies = result.setCookies;
    if (!suppliedHeadersValid(endpoint, headers, setCookies)) {
      return responseValidationFailed();
    }
  } else if (
    Object.values(endpoint.responseHeaders ?? {}).some((declaration) => declaration.required)
  ) {
    return responseValidationFailed();
  }
  const response = await valueResponse(endpoint, value, kind, options);
  if (response.status === 500 && kind !== "json") {
    return response;
  }
  return attachSupplied(response, headers, setCookies);
}

async function directResponse(
  endpoint: Endpoint,
  response: Response,
  kind: string,
): Promise<Response> {
  if (kind === "sse" || kind === "socket") {
    return responseValidationFailed();
  }
  if (kind === "csv" && response.status === endpoint.status) {
    return responseValidationFailed();
  }
  const outputSchema = kind === "json" ? (endpoint.output as { run: unknown }) : null;
  return declaredResponse(endpoint, response, {
    outputSchema: outputSchema as never,
    rawEssences:
      kind === "raw"
        ? (endpoint.output as RawOutput).contentTypes.map((type) => mediaEssence(type))
        : [],
  });
}

async function valueResponse(
  endpoint: Endpoint,
  value: unknown,
  kind: string,
  options: HandlerResultOptions,
): Promise<Response> {
  switch (kind) {
    case "no-content": {
      return value === undefined
        ? new Response(null, { status: endpoint.status })
        : responseValidationFailed();
    }
    case "raw": {
      return responseValidationFailed();
    }
    case "csv": {
      return csvValueResponse(endpoint, value);
    }
    case "sse": {
      return sseValueResponse(endpoint, value, options);
    }
    default: {
      const schema = endpoint.output as {
        run: (input: unknown) => { ok: boolean; value?: unknown };
      };
      const validated = schema.run(value);
      if (!validated.ok) {
        return responseValidationFailed();
      }
      return json(endpoint.status, validated.value ?? null);
    }
  }
}

function sseValueResponse(
  endpoint: Endpoint,
  value: unknown,
  options: HandlerResultOptions,
): Response {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] !== "function"
  ) {
    return responseValidationFailed();
  }
  const output = endpoint.output as SseOutput;
  return typedSseResponse(output.events, value as AsyncIterable<unknown>, {
    errorSchema: output.error,
    onInvalidEvent: options.notifyInvalidEvent,
  });
}
