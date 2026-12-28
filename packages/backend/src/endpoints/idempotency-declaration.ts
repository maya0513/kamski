import { isEndpointIdempotencyStore, registerGuardedStore } from "@kamski-js/core/internal";
import { v } from "@kamski-js/validation";
import type { IdempotencyDeclaration } from "./endpoint-options.ts";
import { isRawOutput } from "./endpoint.ts";
import { assertKnownFields, isRecordValue } from "./declaration-checks-schema.ts";

export function isIdempotencyStore(value: unknown): boolean {
  return isEndpointIdempotencyStore(value);
}

export function assertIdempotencyDeclaration(
  declaration: unknown,
  context: string,
): IdempotencyDeclaration | undefined {
  if (declaration === undefined) {
    return undefined;
  }
  if (!isRecordValue(declaration)) {
    throw new TypeError(
      `${context} declares idempotency as a non-object: declare { store, principal, retainPendingMs, retainCompletedMs, maxStoredResponseBytes }`,
    );
  }
  assertKnownFields(
    declaration,
    ["maxStoredResponseBytes", "principal", "retainCompletedMs", "retainPendingMs", "store"],
    `${context} declares idempotency`,
  );
  assertBoundedInteger(declaration.retainPendingMs, {
    context,
    field: "retainPendingMs",
    max: 2_592_000_000,
    min: 1,
    unit: "milliseconds",
  });
  assertBoundedInteger(declaration.retainCompletedMs, {
    context,
    field: "retainCompletedMs",
    max: 2_592_000_000,
    min: 0,
    unit: "milliseconds",
  });
  assertBoundedInteger(declaration.maxStoredResponseBytes, {
    context,
    field: "maxStoredResponseBytes",
    max: 1_000_000,
    min: 1,
    unit: "bytes",
  });
  if (typeof declaration.principal !== "function") {
    throw new TypeError(`${context} declares idempotency.principal outside a function`);
  }
  if (typeof declaration.store !== "function" && !isEndpointIdempotencyStore(declaration.store)) {
    throw new TypeError(
      `${context} declares idempotency.store outside an endpoint idempotency store declaring scope "process", "host", or "shared"`,
    );
  }
  if (isEndpointIdempotencyStore(declaration.store)) {
    registerGuardedStore(
      "endpoint idempotency store",
      `${context} idempotency`,
      declaration.store.scope,
    );
  }
  return declaration as unknown as IdempotencyDeclaration;
}

function assertBoundedInteger(
  value: unknown,
  bounds: { context: string; field: string; max: number; min: number; unit: string },
): void {
  const { context, field, max, min, unit } = bounds;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${context} declares idempotency.${field} ${String(value)}: the value is an integer number of ${unit} from ${min} to ${max}`,
    );
  }
}

const FRAMEWORK_ERRORS: Record<number, { description: string; schema: unknown }> = {
  400: {
    description:
      "The Idempotency-Key header is missing or invalid: send one key per logical operation, as a non-empty string of at most 512 visible ASCII characters.",
    schema: v.union([
      v.object({ error: v.literal("idempotency_key_required") }),
      v.object({ error: v.literal("idempotency_key_invalid") }),
    ]),
  },
  409: {
    description:
      "A request with the same Idempotency-Key for the same principal is still in progress: retry the same request with the same key after a wait.",
    schema: v.object({ error: v.literal("idempotency_in_progress") }),
  },
  422: {
    description:
      "The Idempotency-Key was already used with a different payload for the same principal: use a new key for a new logical operation.",
    schema: v.object({ error: v.literal("idempotency_key_reused") }),
  },
};

const STATUS_DESCRIPTIONS: Record<number, string> = {
  400: "Bad request",
  409: "Conflict",
  422: "Unprocessable content",
};

export function mergeIdempotencyErrors(
  errors: Record<number, unknown>,
  context: string,
): Record<number, unknown> {
  const merged: Record<number, unknown> = { ...errors };
  for (const [statusText, framework] of Object.entries(FRAMEWORK_ERRORS)) {
    const status = Number(statusText);
    const declared = merged[status];
    if (declared === undefined) {
      merged[status] = { description: framework.description, schema: framework.schema };
      continue;
    }
    const wrapped =
      typeof declared === "object" && declared !== null && "schema" in declared
        ? (declared as { description?: string; headers?: unknown; schema: unknown })
        : { schema: declared };
    if (isRawOutput(wrapped.schema)) {
      throw new Error(
        `${context} declares idempotency beside a raw ${status} error response: the framework answers ${status} with a JSON body, so declare a JSON schema for that status`,
      );
    }
    merged[status] = {
      ...wrapped,
      description:
        wrapped.description === undefined
          ? `${STATUS_DESCRIPTIONS[status]}; ${framework.description}`
          : `${wrapped.description} ${framework.description}`,
      schema: v.union([wrapped.schema as never, framework.schema as never]),
    };
  }
  return merged;
}
