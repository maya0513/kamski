import { queryRecord, takeQueuedSetCookies } from "@kamski-js/core/internal";
import type { SocketOutput } from "@kamski-js/core";
import type { Endpoint } from "./endpoint.ts";
import type { SocketHandle } from "./endpoint-options.ts";
import type { SocketTransport } from "../socket.ts";
import { declarationState } from "./declaration-state.ts";
import { validationFailedResponse } from "./dispatch-shared.ts";
import { json } from "./json.ts";
import type { SocketDispatchResult } from "./socket-dispatch.ts";

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return originUrl.host === host;
}

export function suppliedValid(
  endpoint: Endpoint,
  headers: Record<string, string>,
  setCookies: readonly string[],
): boolean {
  const declared = endpoint.responseHeaders ?? {};
  for (const [name, value] of Object.entries(headers)) {
    if (!Object.hasOwn(declared, name.toLowerCase()) || /[\r\n]/u.test(value)) {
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

export function acceptedResult(
  endpoint: Endpoint,
  headers: Record<string, string>,
  setCookies: readonly string[],
  request: Request,
  refuse: (response: Response) => SocketDispatchResult,
): SocketDispatchResult {
  if (!suppliedValid(endpoint, headers, setCookies)) {
    return refuse(json(500, { error: "response_validation_failed" }));
  }
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    normalized[name.toLowerCase()] = value;
  }
  return {
    accepted: true,
    headers: normalized,
    setCookies: [...setCookies, ...takeQueuedSetCookies(request)],
  };
}

export function validatedSocketInput(
  endpoint: Endpoint,
  params: Record<string, string | string[]>,
  request: Request,
): { response: Response } | { value: Record<string, unknown> } {
  const issues = [];
  const value: Record<string, unknown> = { headers: {}, params: {}, query: {} };
  const positions = [
    ["params", endpoint.input?.params, params],
    [
      "query",
      endpoint.input?.query,
      queryRecord(new URL(request.url).search, declarationState(endpoint).queryArrayKeys),
    ],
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
  const headersSchema = endpoint.input?.headers;
  if (headersSchema !== undefined) {
    const record: Record<string, string> = {};
    for (const name of declarationState(endpoint).headerNames) {
      const headerValue = request.headers.get(name);
      if (headerValue !== null) {
        record[name] = headerValue;
      }
    }
    const result = headersSchema.runAt(record, ["headers"]);
    if (result.ok) {
      value.headers = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  return issues.length > 0
    ? { response: validationFailedResponse(issues.slice(0, 100)) }
    : { value };
}

export function socketHandleFor(args: {
  fail: (error: unknown) => void;
  isClosed: () => boolean;
  output: SocketOutput;
  setClosed: () => void;
  transport: SocketTransport;
}): SocketHandle {
  const { fail, isClosed, output, setClosed, transport } = args;
  return {
    close(code = 1000, reason = "") {
      if (isClosed()) {
        return;
      }
      setClosed();
      transport.close(code, reason);
    },
    onClose(listener) {
      transport.onClose(listener);
    },
    onMessage(listener) {
      transport.onMessage((text) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          setClosed();
          transport.close(1003, "message must be JSON");
          return;
        }
        const result = output.receive.run(parsed);
        if (!result.ok) {
          setClosed();
          transport.close(1003, "message failed its declared schema");
          return;
        }
        try {
          const returned = listener(result.value) as unknown;
          if (returned instanceof Promise) {
            returned.catch((error: unknown) => {
              fail(error);
            });
          }
        } catch (error) {
          fail(error);
        }
      });
    },
    send(message) {
      const result = output.send.run(message);
      if (!result.ok) {
        queueMicrotask(() => {
          fail(new Error("socket send failed its declared schema"));
        });
        return;
      }
      transport.send(JSON.stringify(result.value ?? null));
    },
  };
}
