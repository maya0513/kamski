import type { Issue, Schema } from "@kamski-js/validation";
import { json } from "./json.ts";
import type { WebhookDeclaration } from "./endpoint-options.ts";
import {
  decodedTooLarge,
  formRecord,
  issueOutcome,
  mediaEssence,
  parseJsonBody,
  readBodyBytes,
  responseOutcome,
  validateBody,
  type BodyOutcome,
} from "./body.ts";

export async function verifyWebhookSignature(
  bytes: Uint8Array,
  request: Request,
  options: {
    ctx: unknown;
    notifyVerifyError: (error: unknown) => void;
    webhook: WebhookDeclaration;
  },
): Promise<Response | null> {
  const signature = request.headers.get(options.webhook.signatureHeader);
  if (signature === null || signature === "") {
    return json(400, { error: "webhook_signature_invalid" });
  }
  let verified: unknown;
  try {
    verified = await options.webhook.verify({
      ctx: options.ctx as never,
      headers: new Headers(request.headers),
      rawBody: Uint8Array.from(bytes),
      signature,
    });
  } catch (error) {
    options.notifyVerifyError(error);
    return json(400, { error: "webhook_signature_invalid" });
  }
  return verified === true ? null : json(400, { error: "webhook_signature_invalid" });
}

export function parseWebhookBytes(
  schema: Schema<unknown>,
  bytes: Uint8Array,
  request: Request,
  options: {
    arrayKeys: ReadonlySet<string>;
    maxBodyBytes: number;
    webhook: WebhookDeclaration;
  },
): BodyOutcome {
  const essence = mediaEssence(request.headers.get("content-type"));
  if (essence !== options.webhook.contentType) {
    return responseOutcome(json(415, { error: "unsupported_media_type" }));
  }
  const text = new TextDecoder().decode(bytes);
  if (decodedTooLarge(text, options.maxBodyBytes)) {
    return responseOutcome(json(413, { error: "payload_too_large" }));
  }
  if (options.webhook.contentType === "application/x-www-form-urlencoded") {
    const params = new URLSearchParams(text);
    const arrayKeys = new Set(options.arrayKeys);
    if (schema.description?.kind === "object") {
      for (const [name, field] of Object.entries(schema.description.shape)) {
        if (field.kind === "array" || (field.kind === "optional" && field.inner.kind === "array")) {
          arrayKeys.add(name);
        }
      }
    }
    const entries = [...params.entries()];
    const seen = new Set<string>();
    const repeated: Issue[] = [];
    for (const [name] of entries) {
      if (seen.has(name) && !arrayKeys.has(name)) {
        if (!repeated.some((issue) => issue.params?.field === name)) {
          repeated.push({
            code: "repeated_field",
            message: `body field "${name}" must not be repeated`,
            params: { field: name },
            path: ["body", name],
          });
        }
      }
      seen.add(name);
    }
    if (repeated.length > 0) {
      return issueOutcome(repeated);
    }
    return validateBody(schema, formRecord(entries, arrayKeys, schema));
  }
  if (options.webhook.contentType === "text/plain") {
    return validateBody(schema, text);
  }
  return parseJsonBody(schema, bytes, options.maxBodyBytes);
}

export async function readWebhookBodyValue(
  schema: Schema<unknown>,
  request: Request,
  options: {
    arrayKeys: ReadonlySet<string>;
    ctx: unknown;
    maxBodyBytes: number;
    notifyVerifyError: (error: unknown) => void;
    webhook: WebhookDeclaration;
  },
): Promise<BodyOutcome> {
  const read = await readBodyBytes(request, options.maxBodyBytes);
  if ("response" in read) {
    return responseOutcome(read.response);
  }
  const refused = await verifyWebhookSignature(read.bytes, request, options);
  if (refused !== null) {
    return responseOutcome(refused);
  }
  return parseWebhookBytes(schema, read.bytes, request, options);
}
