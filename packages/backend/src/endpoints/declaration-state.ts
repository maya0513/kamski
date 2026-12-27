import { arrayFieldKeys } from "@kamski-js/core/internal";
import { mediaEssence } from "@kamski-js/validation/internal";
import type { Schema } from "@kamski-js/validation";
import {
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  type Endpoint,
} from "./endpoint.ts";

import { headerFieldNames } from "./declaration-checks-headers.ts";

const EMPTY_KEYS: ReadonlySet<string> = new Set();

export interface DeclarationState {
  bodyArrayKeys: ReadonlySet<string>;
  hasDeps: boolean;
  ok: boolean;
  outputKind: "csv" | "no-content" | "raw" | "schema" | "socket" | "sse";
  headerNames: readonly string[];
  outputSchema: Schema<unknown> | null;
  queryArrayKeys: ReadonlySet<string>;
  rawEssences: readonly string[];
  required: boolean;
}

const declarationCache = new WeakMap<Endpoint, DeclarationState>();

export function declarationState(endpoint: Endpoint): DeclarationState {
  const cached = declarationCache.get(endpoint);
  if (cached !== undefined) {
    return cached;
  }
  const required = endpoint.access.kind === "required",
    requires = endpoint.access.kind === "required" ? endpoint.access.requires : [];
  let ok = true;
  if (required && requires.length === 0) {
    ok = false;
  } else if (paramsDeclarationProblem(endpoint.segments, endpoint.input.params) !== null) {
    ok = false;
  } else if (required && requirementDependenciesProblem(requires) !== null) {
    ok = false;
  }
  let outputKind: DeclarationState["outputKind"] = "schema",
    outputSchema: Schema<unknown> | null = null;
  if (isSocketOutput(endpoint.output)) {
    outputKind = "socket";
  } else if (isSseOutput(endpoint.output)) {
    outputKind = "sse";
  } else if (isCsvOutput(endpoint.output)) {
    outputKind = "csv";
  } else if (isNoContentOutput(endpoint.output)) {
    outputKind = "no-content";
  } else if (isRawOutput(endpoint.output)) {
    outputKind = "raw";
  } else {
    outputSchema = endpoint.output;
  }
  let bodyArrayKeys: ReadonlySet<string> = EMPTY_KEYS;
  if (isMultipartBody(endpoint.input.body)) {
    bodyArrayKeys = arrayFieldKeys(endpoint.input.body.schema);
  } else if (
    endpoint.webhook?.contentType === "application/x-www-form-urlencoded" &&
    endpoint.input.body !== undefined
  ) {
    bodyArrayKeys = arrayFieldKeys(endpoint.input.body);
  }
  const state: DeclarationState = {
    bodyArrayKeys,
    hasDeps: requires.some((req) => req.dependsOn.length > 0),
    headerNames:
      endpoint.input.headers === undefined ? [] : headerFieldNames(endpoint.input.headers),
    ok,
    outputKind,
    outputSchema,
    queryArrayKeys:
      endpoint.input.query === undefined ? EMPTY_KEYS : arrayFieldKeys(endpoint.input.query),
    rawEssences: isRawOutput(endpoint.output)
      ? endpoint.output.contentTypes.map((contentType) => mediaEssence(contentType))
      : [],
    required,
  };
  declarationCache.set(endpoint, state);
  return state;
}
