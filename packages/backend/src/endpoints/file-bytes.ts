import { isMultipartBody } from "@kamski-js/core";
import type { SchemaDescription } from "@kamski-js/validation";

function descriptionBytes(description: SchemaDescription | undefined): number | null {
  if (description === undefined) {
    return null;
  }
  switch (description.kind) {
    case "file": {
      return description.maxSize ?? null;
    }
    case "array": {
      const inner = descriptionBytes(description.item);
      if (inner === null || inner === 0) {
        return inner;
      }
      return description.maxLength === undefined ? null : inner * description.maxLength;
    }
    case "object": {
      let total = 0;
      for (const field of Object.values(description.shape)) {
        const bytes = descriptionBytes(field);
        if (bytes === null) {
          return null;
        }
        total += bytes;
      }
      return total;
    }
    case "optional": {
      return descriptionBytes(description.inner);
    }
    case "union": {
      if (description.options.length === 0) {
        return null;
      }
      let worst = 0;
      for (const option of description.options) {
        const bytes = descriptionBytes(option);
        if (bytes === null) {
          return null;
        }
        worst = Math.max(worst, bytes);
      }
      return worst;
    }
    default: {
      return 0;
    }
  }
}

export function declaredFileBytes(body: unknown): number | null {
  if (body === undefined) {
    return 0;
  }
  const schema = isMultipartBody(body) ? body.schema : body;
  if (typeof schema !== "object" || schema === null) {
    return null;
  }
  return descriptionBytes((schema as { description?: SchemaDescription }).description);
}
