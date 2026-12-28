import { isMultipartBody } from "@kamski-js/core/internal";
import type { Schema, SchemaDescription } from "@kamski-js/validation";

export {
  applyQueuedSetCookies,
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  queueResponseSetCookie,
  requestSnapshot,
  responseSnapshot,
} from "@kamski-js/core/internal";
export { isMultipartBody, isSocketOutput, isSseOutput } from "@kamski-js/core/internal";
export { declaredCsrfCookieName, declaredErrorInfo } from "./endpoints/declared-response.ts";
export { declaredFileBytes } from "./endpoints/file-bytes.ts";
export { createRouteEntries, type DiscoveredEndpoint } from "./routing/route-table.ts";

function descriptionHasUndescribed(description: SchemaDescription): boolean {
  switch (description.kind) {
    case "array": {
      return descriptionHasUndescribed(description.item);
    }
    case "object": {
      return Object.values(description.shape).some(descriptionHasUndescribed);
    }
    case "optional": {
      return descriptionHasUndescribed(description.inner);
    }
    case "union": {
      return description.options.some(descriptionHasUndescribed);
    }
    default: {
      return false;
    }
  }
}

export function hasUndescribedBody(body: unknown): boolean {
  if (body === undefined) {
    return false;
  }
  const schema = isMultipartBody(body) ? body.schema : (body as Schema<unknown>);
  const { description } = schema;
  return description === undefined || descriptionHasUndescribed(description);
}

export interface BodyFieldShape {
  array?: boolean;
  format?: string;
  kind: string;
  required?: boolean;
}

function fieldShape(description: SchemaDescription): BodyFieldShape {
  let current = description;
  let required = true;
  if (current.kind === "optional") {
    required = false;
    current = current.inner;
  }
  let array = false;
  if (current.kind === "array") {
    array = true;
    current = current.item;
    if (current.kind === "optional") {
      current = current.inner;
    }
  }
  const shape: BodyFieldShape = { kind: current.kind };
  if (array) {
    shape.array = true;
  }
  if (current.kind === "string" && current.format !== undefined) {
    shape.format = current.format;
  }
  if (required) {
    shape.required = true;
  }
  return shape;
}

export function bodyFieldShapes(body: unknown): Record<string, BodyFieldShape> | undefined {
  if (body === undefined) {
    return undefined;
  }
  const schema = isMultipartBody(body) ? body.schema : (body as Schema<unknown>);
  const { description } = schema;
  if (description?.kind !== "object") {
    return undefined;
  }
  const shapes: Record<string, BodyFieldShape> = {};
  for (const [name, field] of Object.entries(description.shape)) {
    shapes[name] = fieldShape(field);
  }
  return shapes;
}
