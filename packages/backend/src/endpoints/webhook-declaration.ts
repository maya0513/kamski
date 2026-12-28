import { isHttpToken } from "@kamski-js/core/internal";
import type { WebhookDeclaration } from "./endpoint-options.ts";
import { isRecordValue } from "./declaration-checks-schema.ts";

const SUPPORTED_CONTENT_TYPES = new Set([
  "application/json",
  "application/x-www-form-urlencoded",
  "text/plain",
]);

const TRANSPORT_OWNED_HEADERS = new Set([
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "host",
  "keep-alive",
  "origin",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export function assertWebhookDeclaration(
  declaration: unknown,
  context: string,
): WebhookDeclaration | undefined {
  if (declaration === undefined) {
    return undefined;
  }
  if (!isRecordValue(declaration)) {
    throw new TypeError(
      `${context} declares webhook as a non-object: declare { contentType, signatureHeader, verify } beside the payload schema in input.body`,
    );
  }
  const unknown = Object.keys(declaration).find(
    (key) => !["contentType", "signatureHeader", "verify"].includes(key),
  );
  if (unknown !== undefined) {
    throw new Error(
      `${context} declares webhook with an unknown field "${unknown}": known fields are contentType, signatureHeader, verify, and the payload schema belongs in input.body`,
    );
  }
  if (typeof declaration.contentType !== "string") {
    throw new TypeError(`${context} declares webhook.contentType outside a string`);
  }
  const contentType = declaration.contentType.trim().toLowerCase();
  if (contentType.includes(";")) {
    throw new Error(
      `${context} declares webhook.contentType "${declaration.contentType}": declare the media type essence without parameters`,
    );
  }
  if (
    !SUPPORTED_CONTENT_TYPES.has(contentType) &&
    !/^application\/[!#$%&'*+\-.^_`|~0-9a-z]+\+json$/u.test(contentType)
  ) {
    throw new Error(
      `${context} declares webhook.contentType "${declaration.contentType}": declare one supported media type essence (application/json, an application/*+json type, application/x-www-form-urlencoded, or text/plain)`,
    );
  }
  if (typeof declaration.signatureHeader !== "string") {
    throw new TypeError(`${context} declares webhook.signatureHeader outside a string`);
  }
  if (!isHttpToken(declaration.signatureHeader)) {
    throw new Error(
      `${context} declares webhook.signatureHeader "${declaration.signatureHeader}": declare the provider signature header name`,
    );
  }
  const signatureHeader = declaration.signatureHeader.toLowerCase();
  if (TRANSPORT_OWNED_HEADERS.has(signatureHeader) || signatureHeader.startsWith("sec-")) {
    throw new Error(
      `${context} declares webhook.signatureHeader "${signatureHeader}": declare a provider signature header name such as "x-signature"; headers the transport or browser owns cannot carry the signature`,
    );
  }
  if (typeof declaration.verify !== "function") {
    throw new TypeError(`${context} declares webhook.verify outside a function`);
  }
  return {
    contentType,
    signatureHeader,
    verify: declaration.verify as WebhookDeclaration["verify"],
  };
}
