import { brandEndpoint, type Endpoint } from "./endpoint.ts";
import {
  assertDeclaration,
  assertOutputAndResponses,
  type RawEndpointOptions,
} from "./endpoint-declaration.ts";

export function defineEndpointImpl(options: RawEndpointOptions, handler: unknown): Endpoint {
  const head = assertDeclaration(options);
  if (typeof handler !== "function") {
    throw new TypeError(`${head.context} must declare a handler function`);
  }
  const declared = assertOutputAndResponses(head.options, head.context, head.segments);
  const endpoint = {
    access: head.access,
    ...(declared.cors === undefined ? {} : { cors: declared.cors }),
    errors: declared.errors,
    ...(declared.formResponse === undefined ? {} : { formResponse: declared.formResponse }),
    handler,
    ...(declared.idempotency === undefined ? {} : { idempotency: declared.idempotency }),
    input: head.input,
    invalidates: declared.invalidates,
    method: head.method,
    output: head.options.output,
    path: head.path,
    ...(declared.rateLimits === undefined
      ? {}
      : { rateLimits: Object.freeze([...(head.options.rateLimits as unknown[])]) }),
    responseHeaders: declared.responseHeaders,
    segments: Object.freeze(head.segments),
    status: declared.status,
    transport: declared.transport,
    ...(declared.webhook === undefined ? {} : { webhook: declared.webhook }),
  };
  return Object.freeze(brandEndpoint(endpoint)) as Endpoint;
}
