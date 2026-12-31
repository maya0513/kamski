import {
  DECLARED_ERROR_HEADER,
  isCsvOutput,
  isNoContentOutput,
  isRawOutput,
  type CsvOutput,
} from "@kamski-js/core";
import { csvContentDisposition, serializeCsv } from "@kamski-js/core/internal";
import type { Schema } from "@kamski-js/validation";
import type { Endpoint } from "./endpoint.ts";
import type { NormalizedResponseHeaders, Requirement } from "./endpoint-options.ts";
import { mediaEssence } from "./body.ts";
import { json } from "./json.ts";

export interface DeclaredErrorInfo {
  errorHeaders: Record<number, { name: string; required: boolean }[]>;
  errorStatuses: number[];
  noContent: boolean;
  rawErrorStatuses: number[];
  responseHeaders: { name: string; required: boolean }[];
}

function headerList(
  headers: NormalizedResponseHeaders | undefined,
): { name: string; required: boolean }[] {
  return Object.entries(headers ?? {})
    .map(([name, declaration]) => ({ name, required: declaration.required }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function declaredErrorInfo(endpoint: Endpoint): DeclaredErrorInfo {
  const errorHeaders: DeclaredErrorInfo["errorHeaders"] = {};
  const rawErrorStatuses: number[] = [];
  for (const [status, declared] of Object.entries(endpoint.errors ?? {})) {
    if (isRawOutput(declared.schema)) {
      rawErrorStatuses.push(Number(status));
    }
    if (declared.headers !== undefined && Object.keys(declared.headers).length > 0) {
      errorHeaders[Number(status)] = headerList(declared.headers);
    }
  }
  return {
    errorHeaders,
    errorStatuses: Object.keys(endpoint.errors ?? {})
      .map(Number)
      .toSorted((a, b) => a - b),
    noContent: isNoContentOutput(endpoint.output),
    rawErrorStatuses: rawErrorStatuses.toSorted((a, b) => a - b),
    responseHeaders: headerList(endpoint.responseHeaders),
  };
}

export function declaredCsrfCookieName(endpoint: Endpoint): string | null {
  const names: string[] = [];
  const visit = (requirement: Requirement): void => {
    if (
      requirement.kamskiKind === "csrf" &&
      requirement.kamskiCsrfCookieName !== undefined &&
      !names.includes(requirement.kamskiCsrfCookieName)
    ) {
      names.push(requirement.kamskiCsrfCookieName);
    }
    for (const dependency of requirement.dependsOn ?? []) {
      visit(dependency);
    }
  };
  if (endpoint.access?.kind === "required") {
    for (const requirement of endpoint.access.requires) {
      visit(requirement);
    }
  }
  if (names.length > 1) {
    throw new Error(
      `endpoint ${endpoint.method} ${endpoint.path} declares csrf requirements with different cookie names (${names.join(", ")})`,
    );
  }
  return names[0] ?? null;
}

function validationFailure(): Response {
  return json(500, { error: "response_validation_failed" });
}

function headersValid(
  response: Response,
  declared: NormalizedResponseHeaders | undefined,
): boolean {
  const allowed = new Set(["content-type", "set-cookie", ...Object.keys(declared ?? {})]);
  for (const name of response.headers.keys()) {
    if (!allowed.has(name)) {
      return false;
    }
  }
  for (const [name, declaration] of Object.entries(declared ?? {})) {
    if (declaration.required && !response.headers.has(name)) {
      return false;
    }
  }
  return true;
}

async function jsonBodyValid(response: Response, schema: Schema<unknown>): Promise<boolean> {
  const essence = mediaEssence(response.headers.get("content-type"));
  if (essence !== "application/json" && !essence.endsWith("+json")) {
    return false;
  }
  let text: string;
  try {
    text = await response.clone().text();
  } catch {
    return false;
  }
  if (text.trim() === "") {
    return schema.run(null).ok;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return false;
  }
  return schema.run(parsed).ok;
}

export interface DeclaredResponseDeclarations {
  outputSchema: Schema<unknown> | null;
  rawEssences: readonly string[];
}

export async function declaredResponse(
  endpoint: Endpoint,
  response: Response,
  declarations: DeclaredResponseDeclarations,
): Promise<Response> {
  if (response.status === endpoint.status) {
    return successResponse(endpoint, response, declarations);
  }
  const declared = endpoint.errors?.[response.status];
  if (
    declared === undefined &&
    [301, 302, 303, 307, 308].includes(response.status) &&
    response.headers.has("location")
  ) {
    return response;
  }
  if (declared === undefined || !headersValid(response, declared.headers)) {
    return validationFailure();
  }
  if (isRawOutput(declared.schema)) {
    const essence = mediaEssence(response.headers.get("content-type"));
    const essences = declared.schema.contentTypes.map((type) => mediaEssence(type));
    if (!essences.includes(essence)) {
      return validationFailure();
    }
  } else if (!(await jsonBodyValid(response, declared.schema))) {
    return validationFailure();
  }
  const marked = new Response(response.body, response);
  marked.headers.set(DECLARED_ERROR_HEADER, "1");
  return marked;
}

async function successResponse(
  endpoint: Endpoint,
  response: Response,
  declarations: DeclaredResponseDeclarations,
): Promise<Response> {
  if (!headersValid(response, endpoint.responseHeaders)) {
    return validationFailure();
  }
  if (isNoContentOutput(endpoint.output)) {
    if (response.headers.has("content-type")) {
      return validationFailure();
    }
    let text: string;
    try {
      text = await response.clone().text();
    } catch {
      return validationFailure();
    }
    return text === "" ? response : validationFailure();
  }
  if (declarations.rawEssences.length > 0) {
    const essence = mediaEssence(response.headers.get("content-type"));
    return declarations.rawEssences.includes(essence) ? response : validationFailure();
  }
  if (declarations.outputSchema === null) {
    return response;
  }
  return (await jsonBodyValid(response, declarations.outputSchema))
    ? response
    : validationFailure();
}

export async function csvValueResponse(endpoint: Endpoint, value: unknown): Promise<Response> {
  if (!isCsvOutput(endpoint.output) || typeof value !== "object" || value === null) {
    return validationFailure();
  }
  const output = endpoint.output as CsvOutput;
  const headers = new Headers({ "content-type": "text/csv; charset=utf-8" });
  if (output.filename !== undefined) {
    headers.set("content-disposition", csvContentDisposition(output.filename));
  }
  const asyncIterator = (value as AsyncIterable<unknown>)[Symbol.asyncIterator];
  if (typeof asyncIterator === "function") {
    return csvStreamResponse(output, headers, endpoint.status, value as AsyncIterable<unknown>);
  }
  const iterator = (value as Iterable<unknown>)[Symbol.iterator];
  if (typeof iterator !== "function") {
    return validationFailure();
  }
  try {
    return new Response(serializeCsv(output, value as Iterable<unknown>), {
      headers,
      status: endpoint.status,
    });
  } catch {
    return validationFailure();
  }
}

async function csvStreamResponse(
  output: CsvOutput,
  headers: Headers,
  status: number,
  rows: AsyncIterable<unknown>,
): Promise<Response> {
  const iterator = rows[Symbol.asyncIterator]();
  let first: IteratorResult<unknown>;
  try {
    first = await iterator.next();
  } catch {
    return validationFailure();
  }
  let pending: string;
  try {
    pending = serializeCsv(output, first.done ? [] : [first.value]);
  } catch {
    return validationFailure();
  }
  const encoder = new TextEncoder();
  let finished = first.done === true;
  const stream = new ReadableStream<Uint8Array>({
    async cancel() {
      await iterator.return?.();
    },
    async pull(controller) {
      if (pending !== "") {
        controller.enqueue(encoder.encode(pending));
        pending = "";
        return;
      }
      if (finished) {
        controller.close();
        return;
      }
      const next = await iterator.next();
      if (next.done) {
        finished = true;
        controller.close();
        return;
      }
      controller.enqueue(
        encoder.encode(serializeCsv(output, [next.value]).split("\n").slice(1).join("\n")),
      );
    },
  });
  return new Response(stream, { headers, status });
}
