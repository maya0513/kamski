import { parsePath } from "@kamski-js/core";
import { assertParamsDeclaration, endpointContext } from "./declaration-checks.ts";
import { normalizedResponseHeaders } from "./declaration-checks-headers.ts";
import {
  assertAccessDeclarations,
  assertDeclaration,
  assertInputDeclarations,
  assertOutputAndResponses,
} from "./endpoint-declaration.ts";
import type { Endpoint, RuntimeAccess } from "./endpoint.ts";
import type { AnyEndpointOptions } from "./endpoint-options.ts";

export const endpointBrand: unique symbol = Symbol("kamski.backend.endpoint");

export function defineEndpointImpl(
  options: AnyEndpointOptions,
  handler: (...args: never[]) => unknown,
): Endpoint {
  const callHandler = handler as Endpoint["handler"];
  assertDeclaration(options);
  const context = endpointContext(options.method, options.path);
  assertInputDeclarations(options, context);
  const {
      declaredIdempotency,
      declaredRateLimits,
      declaredWebhook,
      declaredCors,
      declaredStatus,
      declaredErrors,
      declaredResponseHeaders,
    } = assertOutputAndResponses(options, context),
    segments = parsePath(options.path);
  assertParamsDeclaration(segments, options.input?.params, context);
  const access: RuntimeAccess =
    options.auth === "public"
      ? Object.freeze({ kind: "public" as const })
      : Object.freeze({
          kind: "required" as const,
          requires: Object.freeze([...options.auth.requires]),
        });
  assertAccessDeclarations({ access, context, method: options.method, path: options.path });
  const rateLimits =
    declaredRateLimits === undefined
      ? undefined
      : Object.freeze(
          declaredRateLimits.map((rateLimit) => {
            if (rateLimit.keyKind !== "session") {
              return rateLimit;
            }
            const sessionIndex =
              access.kind === "required"
                ? access.requires.findIndex((req) => req.kamskiKind === "session")
                : -1;
            if (sessionIndex === -1) {
              throw new Error(
                `${context} declares rateLimits[${rateLimit.index}] key "session" without a session requirement in auth.requires`,
              );
            }
            return Object.freeze({ ...rateLimit, sessionIndex });
          }),
        );
  return Object.freeze({
    [endpointBrand]: true as const,
    access,
    handler: callHandler,
    input: Object.freeze({ ...options.input }),
    errors: Object.freeze({ ...declaredErrors }),
    idempotency: declaredIdempotency,
    webhook: declaredWebhook,
    cors: declaredCors,
    rateLimits,
    responseHeaders: normalizedResponseHeaders(declaredResponseHeaders),
    method: options.method,
    output: options.output,
    path: options.path,
    status: declaredStatus ?? 200,
    segments: Object.freeze([...segments]),
  });
}
