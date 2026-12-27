import { mediaEssence } from "@kamski-js/validation/internal";
import {
  csvContentDisposition,
  serializeCsv,
  serializeCsvChunks,
  withMutatedHeaders,
} from "@kamski-js/core/internal";
import {
  DECLARED_ERROR_HEADER,
  isCsvOutput,
  isNoContentOutput,
  isWithResponse,
} from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import {
  applySuppliedResponseHeaders,
  normalizedResponseHeaders,
  responseHeadersProblem,
  suppliedResponseHeaders,
  type NormalizedResponseHeaders,
} from "./declaration-checks-headers.ts";
import { isRawOutput, json, type Endpoint } from "./endpoint.ts";

const encoder = new TextEncoder();

interface DeclaredShape {
  headers: NormalizedResponseHeaders;
  isError: boolean;
  noContent: boolean;
  rawEssences: readonly string[];
  schema: Schema<unknown> | null;
}

function declaredShape(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssences: readonly string[] },
): DeclaredShape {
  if (value.status === endpoint.status) {
    return {
      headers: endpoint.responseHeaders,
      isError: false,
      noContent: isNoContentOutput(endpoint.output),
      rawEssences: declarations.rawEssences,
      schema: declarations.outputSchema,
    };
  }
  const entry = endpoint.errors[value.status],
    declared = entry !== undefined && "schema" in entry ? entry.schema : entry,
    headers =
      entry !== undefined && "schema" in entry
        ? normalizedResponseHeaders(entry.headers)
        : normalizedResponseHeaders();
  if (declared === undefined) {
    return { headers, isError: true, noContent: false, rawEssences: [], schema: null };
  }
  if (isRawOutput(declared)) {
    return {
      headers,
      isError: true,
      noContent: false,
      rawEssences: declared.contentTypes.map((contentType) => mediaEssence(contentType)),
      schema: null,
    };
  }
  return { headers, isError: true, noContent: false, rawEssences: [], schema: declared };
}

function headerNamesOf(value: Response): string[] {
  return [...value.headers.keys()];
}

function acceptedResponse(value: Response, isError: boolean): Response {
  if (!isError) {
    return value;
  }
  return withMutatedHeaders(value, (headers) => {
    headers.set(DECLARED_ERROR_HEADER, "1");
  });
}

export async function declaredResponse(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssences: readonly string[] },
): Promise<Response> {
  const failed = json(500, { error: "response_validation_failed" }),
    shape = declaredShape(endpoint, value, declarations),
    actual = mediaEssence(value.headers.get("content-type"));
  if (
    responseHeadersProblem(
      shape.headers,
      headerNamesOf(value),
      shape.noContent ? ["set-cookie"] : ["content-type", "set-cookie"],
    ) !== null
  ) {
    return failed;
  }
  if (shape.noContent) {
    try {
      const text = await value.clone().text();
      return text === "" ? acceptedResponse(value, shape.isError) : failed;
    } catch {
      return failed;
    }
  }
  if (shape.rawEssences.length > 0) {
    return shape.rawEssences.includes(actual) ? acceptedResponse(value, shape.isError) : failed;
  }
  if (shape.schema === null || actual !== "application/json") {
    return failed;
  }
  try {
    const text = await value.clone().text(),
      parsed: unknown = text === "" ? null : (JSON.parse(text) as unknown);
    return shape.schema.run(parsed).ok ? acceptedResponse(value, shape.isError) : failed;
  } catch {
    return failed;
  }
}

export interface DeclaredHeaderInfo {
  name: string;
  required: boolean;
}

export interface DeclaredErrorInfo {
  errorHeaders: Record<string, DeclaredHeaderInfo[]>;
  errorStatuses: number[];
  noContent: boolean;
  rawErrorStatuses: number[];
  responseHeaders: DeclaredHeaderInfo[];
}

function headerInfoList(normalized: NormalizedResponseHeaders): DeclaredHeaderInfo[] {
  return Object.entries(normalized)
    .map(([name, header]) => ({ name, required: header.required }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function declaredErrorInfo(endpoint: Endpoint): DeclaredErrorInfo {
  const errorStatuses: number[] = [],
    rawErrorStatuses: number[] = [],
    errorHeaders: Record<string, DeclaredHeaderInfo[]> = {};
  for (const [statusText, entry] of Object.entries(endpoint.errors)) {
    const status = Number(statusText),
      declared = "schema" in entry ? entry.schema : entry;
    errorStatuses.push(status);
    if (isRawOutput(declared)) {
      rawErrorStatuses.push(status);
    }
    if ("schema" in entry) {
      const headers = headerInfoList(normalizedResponseHeaders(entry.headers));
      if (headers.length > 0) {
        errorHeaders[statusText] = headers;
      }
    }
  }
  errorStatuses.sort((a, b) => a - b);
  rawErrorStatuses.sort((a, b) => a - b);
  return {
    errorHeaders,
    errorStatuses,
    noContent: isNoContentOutput(endpoint.output),
    rawErrorStatuses,
    responseHeaders: headerInfoList(endpoint.responseHeaders),
  };
}

export function declaredCsrfCookieName(endpoint: Endpoint): string | null {
  if (endpoint.access.kind === "public") {
    return null;
  }
  const names = new Set<string>();
  const visit = (req: (typeof endpoint.access.requires)[number]): void => {
    if (req.kamskiKind === "csrf" && req.kamskiCsrfCookieName !== undefined) {
      names.add(req.kamskiCsrfCookieName);
    }
    for (const dep of req.dependsOn) {
      visit(dep);
    }
  };
  for (const req of endpoint.access.requires) {
    visit(req);
  }
  if (names.size > 1) {
    throw new Error(
      `endpoint ${endpoint.method} ${endpoint.path} declares CSRF requirements with different cookie names (${[...names].toSorted().join(", ")}): the generated client reads one CSRF cookie, so the endpoint declarations share one session manager`,
    );
  }
  return names.values().next().value ?? null;
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function"
  );
}

export function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

export function noContentValueResponse(endpoint: Endpoint, value: unknown): Response {
  const failed = json(500, { error: "response_validation_failed" }),
    wrapped = isWithResponse(value) ? value : null;
  if ((wrapped === null ? value : wrapped.value) !== undefined) {
    return failed;
  }
  const supplied = suppliedResponseHeaders(endpoint.responseHeaders, wrapped);
  if (supplied === null) {
    return failed;
  }
  const response = new Response(null, { status: endpoint.status });
  applySuppliedResponseHeaders(response.headers, supplied);
  return response;
}

export async function csvValueResponse(endpoint: Endpoint, value: unknown): Promise<Response> {
  const failed = json(500, { error: "response_validation_failed" });
  if (!isCsvOutput(endpoint.output)) {
    return failed;
  }
  const { output } = endpoint;
  const wrapped = isWithResponse(value) ? value : null,
    rows = wrapped === null ? value : wrapped.value,
    supplied = suppliedResponseHeaders(endpoint.responseHeaders, wrapped);
  if ((!isIterable(rows) && !isAsyncIterable(rows)) || supplied === null) {
    return failed;
  }
  const body = await (async (): Promise<string | ReadableStream<Uint8Array> | null> => {
    if (isAsyncIterable(rows)) {
      const chunks = serializeCsvChunks(output, rows)[Symbol.asyncIterator]();
      const buffered: string[] = [];
      const pullBuffered = async (remaining: number): Promise<void> => {
        if (remaining === 0) {
          return;
        }
        const next = await chunks.next();
        if (next.done === true) {
          return;
        }
        buffered.push(next.value);
        await pullBuffered(remaining - 1);
      };
      try {
        await pullBuffered(2);
      } catch {
        return null;
      }
      return new ReadableStream<Uint8Array>({
        async pull(controller): Promise<void> {
          const head = buffered.shift();
          if (head !== undefined) {
            controller.enqueue(encoder.encode(head));
            return;
          }
          try {
            const next = await chunks.next();
            if (next.done === true) {
              controller.close();
            } else {
              controller.enqueue(encoder.encode(next.value));
            }
          } catch (error) {
            controller.error(error);
          }
        },
        async cancel(): Promise<void> {
          await chunks.return?.();
        },
      });
    }
    try {
      return serializeCsv(output, rows);
    } catch {
      return null;
    }
  })();
  if (body === null) {
    return failed;
  }
  const response = new Response(body, {
    headers: { "content-type": output.contentType },
    status: endpoint.status,
  });
  if (output.filename !== undefined) {
    response.headers.set("content-disposition", csvContentDisposition(output.filename));
  }
  applySuppliedResponseHeaders(response.headers, supplied);
  return response;
}
