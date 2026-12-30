import {
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
} from "@kamski-js/core";
import { arrayFieldKeys } from "@kamski-js/core/internal";
import type { Endpoint } from "./endpoint.ts";
import { headerFieldNames } from "./declaration-checks-headers.ts";
import { assertRateLimitDeclarations, type RuntimeRateLimit } from "./rate-limit-declaration.ts";

export type OutputKind = "csv" | "json" | "no-content" | "raw" | "socket" | "sse";

export interface DeclarationState {
  bodyArrayKeys: Set<string>;
  hasDeps: boolean;
  headerNames: string[];
  outputKind: OutputKind;
  queryArrayKeys: Set<string>;
  rateLimits: RuntimeRateLimit[] | undefined;
  sessionIndex: number;
}

const states = new WeakMap<object, DeclarationState>();

export function outputKindOf(output: unknown): OutputKind {
  if (isSocketOutput(output)) {
    return "socket";
  }
  if (isSseOutput(output)) {
    return "sse";
  }
  if (isCsvOutput(output)) {
    return "csv";
  }
  if (isRawOutput(output)) {
    return "raw";
  }
  if (isNoContentOutput(output)) {
    return "no-content";
  }
  return "json";
}

export function declarationState(endpoint: Endpoint): DeclarationState {
  const cached = states.get(endpoint);
  if (cached !== undefined) {
    return cached;
  }
  const requires = endpoint.access?.kind === "required" ? endpoint.access.requires : [];
  const sessionIndex = requires.findIndex((requirement) => requirement.kamskiKind === "session");
  const rateLimits = assertRateLimitDeclarations(
    endpoint.rateLimits,
    `endpoint ${endpoint.method} ${endpoint.path}`,
  );
  for (const rateLimit of rateLimits ?? []) {
    rateLimit.sessionIndex = sessionIndex;
  }
  const body = endpoint.input?.body;
  const formBody =
    (endpoint.webhook?.contentType === "application/x-www-form-urlencoded" ||
      (endpoint.transport ?? []).includes("form")) &&
    body !== undefined &&
    !isMultipartBody(body);
  const state: DeclarationState = {
    bodyArrayKeys:
      formBody && body !== undefined ? arrayFieldKeys(body as never) : new Set<string>(),
    hasDeps: requires.some((requirement) => (requirement.dependsOn ?? []).length > 0),
    headerNames: headerFieldNames(endpoint.input?.headers),
    outputKind: outputKindOf(endpoint.output),
    queryArrayKeys:
      endpoint.input?.query === undefined
        ? new Set<string>()
        : arrayFieldKeys(endpoint.input.query),
    rateLimits,
    sessionIndex,
  };
  states.set(endpoint, state);
  return state;
}
