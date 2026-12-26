import { isHttpToken } from "@kamski-js/core/internal";
import { mediaEssence } from "@kamski-js/validation/internal";

export interface WebhookVerifyArgs<Ctx> {
  ctx: Readonly<Ctx>;
  headers: Headers;
  rawBody: Uint8Array<ArrayBuffer>;
  signature: string;
}

export interface WebhookDeclaration<Ctx = unknown> {
  contentType: string;
  signatureHeader: string;
  verify(args: WebhookVerifyArgs<Ctx>): boolean | Promise<boolean>;
}

export interface RuntimeWebhook {
  contentType: string;
  signatureHeader: string;
  verify: unknown;
}

const DECLARATION_KEYS = new Set(["contentType", "signatureHeader", "verify"]);

const RESERVED_SIGNATURE_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "host",
  "origin",
  "referer",
  "transfer-encoding",
  "upgrade",
]);

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function supportedContentType(contentType: string): boolean {
  return (
    contentType === "application/json" ||
    contentType === "application/x-www-form-urlencoded" ||
    contentType === "text/plain" ||
    /^[^/]+\/[^/]+\+json$/u.test(contentType)
  );
}

function assertContentType(value: Record<string, unknown>, context: string): string {
  const declared = value.contentType;
  if (typeof declared !== "string") {
    throw new TypeError(
      `${context} declares webhook.contentType outside a string: declare the media type the provider sends, such as "application/json", "application/x-www-form-urlencoded", or "text/plain"`,
    );
  }
  const contentType = mediaEssence(declared);
  if (contentType !== declared.toLowerCase() || !supportedContentType(contentType)) {
    throw new Error(
      `${context} declares webhook.contentType ${JSON.stringify(declared)}: declare one supported media type essence without parameters, "application/json", a "+json" media type, "application/x-www-form-urlencoded", or "text/plain", so the framework knows how to parse the verified bytes`,
    );
  }
  return contentType;
}

function assertSignatureHeader(value: Record<string, unknown>, context: string): string {
  const declared = value.signatureHeader;
  if (typeof declared !== "string") {
    throw new TypeError(
      `${context} declares webhook.signatureHeader outside a string: declare the header the provider signs in, such as "x-signature"`,
    );
  }
  const signatureHeader = declared.toLowerCase();
  if (
    !isHttpToken(declared) ||
    RESERVED_SIGNATURE_HEADERS.has(signatureHeader) ||
    signatureHeader.startsWith("sec-")
  ) {
    throw new Error(
      `${context} declares webhook.signatureHeader ${JSON.stringify(declared)}: declare a provider signature header name such as "x-signature"; headers the transport or browser owns cannot carry the signature`,
    );
  }
  return signatureHeader;
}

export function assertWebhookDeclaration(
  value: unknown,
  context: string,
): RuntimeWebhook | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isObjectLike(value)) {
    throw new TypeError(
      `${context} declares webhook as a non-object: declare { contentType, signatureHeader, verify } beside the payload schema in input.body`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!DECLARATION_KEYS.has(key)) {
      throw new Error(
        `${context} declares webhook with an unknown field "${key}": known fields are ${[...DECLARATION_KEYS].join(", ")}, and the payload schema belongs in input.body`,
      );
    }
  }
  const contentType = assertContentType(value, context),
    signatureHeader = assertSignatureHeader(value, context),
    { verify } = value;
  if (typeof verify !== "function") {
    throw new TypeError(
      `${context} declares webhook.verify outside a function: declare verify as a function receiving { rawBody, signature, headers, ctx } and returning true only when the signature matches the raw bytes`,
    );
  }
  return Object.freeze({ contentType, signatureHeader, verify });
}
