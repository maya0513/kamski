import {
  isCsvOutput,
  isSafeReturnPath,
  isSocketOutput,
  isSseOutput,
  type Segment,
} from "@kamski-js/core";
import type {
  EndpointOptions,
  EndpointTransport,
  FormResponseDeclaration,
  IdempotencyDeclaration,
  Requirement,
  WebhookDeclaration,
} from "./endpoint-options.ts";
import { isRecordValue } from "./declaration-checks-schema.ts";

type RawOptions = Omit<EndpointOptions, "errors" | "status"> & {
  errors?: Record<number, unknown> | undefined;
  status?: number | undefined;
} & Record<string, unknown>;

export interface TransportDeclarationResult {
  formResponse: FormResponseDeclaration | undefined;
  transport: readonly EndpointTransport[];
}

const STATE_CHANGING = new Set(["DELETE", "PATCH", "POST", "PUT"]);

export function isStateChangingMethod(method: string): boolean {
  return STATE_CHANGING.has(method);
}

export function transportOf(endpoint: {
  transport?: readonly EndpointTransport[] | undefined;
}): readonly EndpointTransport[] {
  return endpoint.transport ?? ["fetch"];
}

function assertTransportList(options: RawOptions, context: string): EndpointTransport[] {
  const declared: unknown = options.transport;
  if (declared === undefined) {
    return ["fetch"];
  }
  if (!isStateChangingMethod(options.method)) {
    throw new Error(
      `${context} declares transport on a safe method: transport belongs to a method that changes state`,
    );
  }
  if (!Array.isArray(declared) || declared.length === 0) {
    throw new TypeError(
      `${context} declares transport outside a non-empty array: declare transport: ["fetch"], transport: ["fetch", "form"], or transport: ["form"]`,
    );
  }
  const transport: EndpointTransport[] = [];
  for (const entry of declared) {
    if (entry !== "fetch" && entry !== "form") {
      throw new Error(
        `${context} declares transport ${JSON.stringify(entry)}: known transports are "fetch" and "form"`,
      );
    }
    if (transport.includes(entry)) {
      throw new Error(`${context} declares transport "${entry}" more than once`);
    }
    transport.push(entry);
  }
  return transport;
}

function assertFormResponse(
  options: RawOptions,
  context: string,
  segments: readonly Segment[],
): FormResponseDeclaration {
  const declared: unknown = options.formResponse;
  if (declared === undefined) {
    throw new Error(
      `${context} declares the "form" transport without a formResponse: declare formResponse: { redirect: "/path" } or formResponse: { page: "<!doctype html>..." } so a document navigation has a declared answer`,
    );
  }
  if (!isRecordValue(declared)) {
    throw new TypeError(`${context} declares formResponse outside an object`);
  }
  for (const key of Object.keys(declared)) {
    if (key !== "page" && key !== "redirect") {
      throw new Error(
        `${context} declares formResponse with the unknown field "${key}": known fields are page, redirect`,
      );
    }
  }
  const hasPage = declared.page !== undefined;
  const hasRedirect = declared.redirect !== undefined;
  if (hasPage === hasRedirect) {
    throw new Error(
      `${context} declares formResponse with ${hasPage ? "both page and redirect" : "neither page nor redirect"}: declare exactly one of page and redirect`,
    );
  }
  if (hasPage) {
    if (typeof declared.page !== "string" || declared.page === "") {
      throw new TypeError(`${context} declares formResponse.page outside a non-empty HTML string`);
    }
    return { page: declared.page };
  }
  const redirect = declared.redirect as string;
  assertRedirectPath(redirect, context, segments);
  return { redirect };
}

function assertRedirectPath(
  redirect: unknown,
  context: string,
  segments: readonly Segment[],
): void {
  if (typeof redirect !== "string" || !isSafeReturnPath(redirect)) {
    throw new Error(
      `${context} declares formResponse.redirect outside a same-origin path: declare a path such as "/thanks"`,
    );
  }
  const params = new Set(
    segments.filter((segment) => segment.kind !== "static").map((segment) => segment.name),
  );
  for (const match of redirect.matchAll(/\[(?<name>[^\]]*)\]/gu)) {
    const name = match.groups?.name as string;
    if (!params.has(name)) {
      throw new Error(
        `${context} declares formResponse.redirect with the placeholder [${name}], which is not a path parameter of the endpoint`,
      );
    }
  }
  const withoutPlaceholders = redirect.replaceAll(/\[[^\]]*\]/gu, "x");
  if (withoutPlaceholders.includes("[") || withoutPlaceholders.includes("]")) {
    throw new Error(
      `${context} declares formResponse.redirect with a malformed placeholder: write [name] for a path parameter`,
    );
  }
}

function assertFormPlacement(args: {
  context: string;
  declaredIdempotency: IdempotencyDeclaration | undefined;
  declaredWebhook: WebhookDeclaration | undefined;
  options: RawOptions;
}): void {
  const { context, options } = args;
  if (options.method !== "POST") {
    throw new Error(
      `${context} declares the "form" transport on ${options.method}: a native form submits POST, so declare the form transport on a POST endpoint`,
    );
  }
  if (
    isSseOutput(options.output) ||
    isSocketOutput(options.output) ||
    isCsvOutput(options.output)
  ) {
    throw new Error(
      `${context} declares the "form" transport beside a streaming or file output: a document navigation answers with the declared formResponse, so declare a schema, raw, or no-content output`,
    );
  }
  if (args.declaredWebhook !== undefined) {
    throw new Error(
      `${context} declares the "form" transport beside webhook: a signed delivery is not a browser form submission`,
    );
  }
  if (args.declaredIdempotency !== undefined) {
    throw new Error(
      `${context} declares the "form" transport beside idempotency: a native form cannot send an Idempotency-Key header`,
    );
  }
  const requires: readonly Requirement<unknown, never>[] =
    options.auth === "public" ? [] : options.auth.requires;
  if (requires.some((requirement) => requirement.kamskiKind === "csrf")) {
    throw new Error(
      `${context} declares the "form" transport beside a CSRF requirement: a native form cannot send the CSRF token header, so the submission would always fail verification`,
    );
  }
}

export function assertTransportDeclaration(args: {
  context: string;
  declaredIdempotency: IdempotencyDeclaration | undefined;
  declaredWebhook: WebhookDeclaration | undefined;
  options: RawOptions;
  segments: readonly Segment[];
}): TransportDeclarationResult {
  const transport = assertTransportList(args.options, args.context);
  if (!transport.includes("form")) {
    if (args.options.formResponse !== undefined) {
      throw new Error(
        `${args.context} declares formResponse without the "form" transport: add "form" to transport or remove formResponse`,
      );
    }
    return { formResponse: undefined, transport: Object.freeze(transport) };
  }
  assertFormPlacement(args);
  const formResponse = assertFormResponse(args.options, args.context, args.segments);
  return { formResponse: Object.freeze(formResponse), transport: Object.freeze(transport) };
}
