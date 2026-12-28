import { isNoContentOutput, isSocketOutput, isSseOutput } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import { isSchema } from "./endpoint.ts";
import type { RawEndpointOptions } from "./endpoint-declaration.ts";
import { assertSseDeclaration } from "./declaration-checks-headers.ts";
import { assertNoCoerce, assertNoFile, describedSchema } from "./declaration-checks-schema.ts";

const BODY_STATUSES = new Set([200, 201, 202, 203, 206, 207, 208, 226]);

export function assertStatus(options: RawEndpointOptions, context: string): number {
  const { output, status } = options;
  if (status === 205) {
    throw new Error(
      `${context} declares status 205: 205 Reset Content is not a supported success status`,
    );
  }
  if (isSseOutput(output)) {
    if (status !== undefined || options.errors !== undefined || options.rateLimits !== undefined) {
      throw new Error(
        `${context} declares status, errors, or rateLimits beside sse events: an sse endpoint answers 200 and reports failures as events`,
      );
    }
    return 200;
  }
  if (isSocketOutput(output)) {
    if (status !== undefined && status !== 101) {
      throw new Error(
        `${context} declares status, errors, or rateLimits beside a socket output: a socket endpoint answers 101 (declared status ${String(status)})`,
      );
    }
    if (options.errors !== undefined || options.rateLimits !== undefined) {
      throw new Error(
        `${context} declares status, errors, or rateLimits beside a socket output: a socket endpoint answers 101`,
      );
    }
    return 101;
  }
  if (isNoContentOutput(output)) {
    const expected = options.method === "HEAD" ? 200 : 204;
    if (status !== undefined && status !== expected) {
      throw new Error(
        `${context} declares status ${String(status)} beside a no-content output: a ${options.method} no-content endpoint answers ${expected}`,
      );
    }
    return expected;
  }
  if (options.method === "HEAD") {
    throw new Error(
      `${context} declares a body output on HEAD: a HEAD response carries no body, so declare output: noContent() and put the metadata in responseHeaders`,
    );
  }
  if (status === 204) {
    throw new Error(
      `${context} declares status 204 beside a body output: 204 carries no body, so declare output: noContent()`,
    );
  }
  if (status === undefined) {
    return 200;
  }
  if (typeof status !== "number" || !BODY_STATUSES.has(status)) {
    throw new Error(
      `${context} declares status ${String(status)}: a body output declares one of 200, 201, 202, 203, 206, 207, 208, and 226`,
    );
  }
  return status;
}

export function assertOutputSchema(options: RawEndpointOptions, context: string): void {
  const { output } = options;
  if (isSseOutput(output)) {
    const events = assertSseDeclaration(output, options.method, context);
    for (const schema of Object.values(events)) {
      assertNoCoerce(schema.description as never, context, "output");
      assertNoFile(schema.description as never, context, "events");
    }
    if (output.error !== undefined) {
      const errorSchema = output.error as Schema<unknown>;
      assertNoCoerce(errorSchema.description as never, context, "output");
      assertNoFile(errorSchema.description as never, context, "events");
    }
    return;
  }
  if (isSocketOutput(output)) {
    if (options.method !== "GET") {
      throw new Error(
        `${context} declares a socket output with method ${options.method}: a socket endpoint declares method "GET"`,
      );
    }
    if (!isSchema(output.receive) || !isSchema(output.send)) {
      throw new Error(`${context} declares a socket output without message schemas`);
    }
    for (const schema of [output.receive, output.send]) {
      const description = describedSchema(schema, context, "socket message");
      assertNoCoerce(description, context, "output");
      assertNoFile(description, context, "output");
    }
    return;
  }
  if (isSchema(output) && !isNoContentOutput(output)) {
    const description = describedSchema(output, context, "output");
    assertNoCoerce(description, context, "output");
    assertNoFile(description, context, "output");
  }
}
