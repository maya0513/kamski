import { isMultipartBody, json, type RuntimeInputSpec } from "./endpoint.ts";
import { arrayFieldKeys } from "../routing/match.ts";
import type { Issue, Result, Schema } from "../validation/schema.ts";

export interface BodyOutcome {
  value?: unknown;
  response?: Response;
  issues: Issue[];
}

const NO_ISSUES: Issue[] = [];

const BODY_PATH: readonly string[] = Object.freeze(["body"]);

function parseJsonText(text: string): Result<unknown> {
  if (!/\S/u.test(text)) {
    return { ok: true, value: undefined };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      issues: [
        {
          path: ["body"],
          code: "invalid_json",
          message: "body は正しい JSON でなければなりません",
        },
      ],
    };
  }
}

const bodyEncoder = new TextEncoder();

const bodyDecoder = new TextDecoder();

function utf8LengthExceeds(text: string, limit: number): boolean {
  if (text.length * 3 <= limit) {
    return false;
  }
  return bodyEncoder.encode(text).length > limit;
}

function contentLengthExceeds(request: Request, limit: number): boolean {
  const header = request.headers.get("content-length");
  if (header === null) {
    return false;
  }
  const length = Number(header);
  return Number.isFinite(length) && length > limit;
}

function payloadTooLarge(): Response {
  return json(413, { error: "payload_too_large" });
}

type CappedBody =
  | { kind: "bytes"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "exceeded" }
  | { kind: "unavailable" };

async function readBodyCapped(request: Request, limit: number): Promise<CappedBody> {
  const { body } = request;
  if (body === null) {
    return { kind: "unavailable" };
  }
  const reader = body.getReader();
  let chunks: Uint8Array[] | null = null;
  let first: Uint8Array | null = null;
  let total = 0;
  for (;;) {
    const step = await reader.read();
    if (step.done) {
      break;
    }
    total += step.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return { kind: "exceeded" };
    }
    if (first === null) {
      first = step.value;
    } else if (chunks === null) {
      chunks = [first, step.value];
    } else {
      chunks.push(step.value);
    }
  }
  if (chunks === null) {
    if (first === null) {
      return { bytes: new Uint8Array(0), kind: "bytes" };
    }
    const { buffer } = first;
    return {
      bytes:
        buffer instanceof ArrayBuffer
          ? new Uint8Array(buffer, first.byteOffset, first.byteLength)
          : new Uint8Array(first),
      kind: "bytes",
    };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, kind: "bytes" };
}

async function readFormData(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

function formDataRequest(request: Request, bytes: Uint8Array<ArrayBuffer>): Request {
  return new Request(request.url, {
    body: bytes,
    headers: { "content-type": String(request.headers.get("content-type")) },
    method: request.method,
  });
}

async function readMultipartValue(
  schema: Schema<unknown>,
  request: Request,
  maxBodyBytes: number,
): Promise<BodyOutcome> {
  const capped = await readBodyCapped(request, maxBodyBytes);
  if (capped.kind === "exceeded") {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  const form = await readFormData(
    capped.kind === "bytes" ? formDataRequest(request, capped.bytes) : request,
  );
  if (form === null) {
    return {
      issues: NO_ISSUES,
      response: json(400, {
        error: "validation_failed",
        issues: [
          {
            path: ["body"],
            code: "invalid_form_data",
            message: "body は正しいフォームデータでなければなりません",
          },
        ],
      }),
    };
  }
  const arrayKeys = arrayFieldKeys(schema),
    record: Record<string, unknown> = {};
  let totalBytes = 0;
  for (const [name, value] of form.entries()) {
    totalBytes += typeof value === "string" ? bodyEncoder.encode(value).length : value.size;
    if (arrayKeys.has(name)) {
      const existing = record[name];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        Object.defineProperty(record, name, {
          configurable: true,
          enumerable: true,
          value: [value],
          writable: true,
        });
      }
    } else if (!Object.hasOwn(record, name)) {
      Object.defineProperty(record, name, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    }
  }
  if (totalBytes > maxBodyBytes) {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  const result = schema.runAt(record, BODY_PATH);
  if (result.ok) {
    return { issues: NO_ISSUES, value: result.value };
  }
  return { issues: result.issues };
}

function mediaType(request: Request): string {
  const header = request.headers.get("content-type");
  if (header === null) {
    return "";
  }
  const semi = header.indexOf(";");
  return (semi === -1 ? header : header.slice(0, semi)).trim().toLowerCase();
}

function unsupportedMediaType(): Response {
  return json(415, { error: "unsupported_media_type" });
}

export async function readBodyValue(
  spec: RuntimeInputSpec["body"],
  request: Request,
  maxBodyBytes: number,
): Promise<BodyOutcome> {
  if (spec === undefined) {
    return { issues: NO_ISSUES };
  }
  if (contentLengthExceeds(request, maxBodyBytes)) {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  if (isMultipartBody(spec)) {
    if (mediaType(request) !== "multipart/form-data") {
      return { issues: NO_ISSUES, response: unsupportedMediaType() };
    }
    return readMultipartValue(spec.schema, request, maxBodyBytes);
  }
  const type = mediaType(request);
  if (type !== "" && type !== "application/json" && !/^[^/]+\/[^/]+\+json$/u.test(type)) {
    return { issues: NO_ISSUES, response: unsupportedMediaType() };
  }
  const capped = await readBodyCapped(request, maxBodyBytes);
  if (capped.kind === "exceeded") {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  const text = capped.kind === "bytes" ? bodyDecoder.decode(capped.bytes) : await request.text();
  if (type === "" && /\S/u.test(text)) {
    return { issues: NO_ISSUES, response: unsupportedMediaType() };
  }
  return jsonBodyOutcome(spec, text, maxBodyBytes);
}

function jsonBodyOutcome(spec: Schema<unknown>, text: string, maxBodyBytes: number): BodyOutcome {
  if (utf8LengthExceeds(text, maxBodyBytes)) {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return {
      issues: NO_ISSUES,
      response: json(400, { error: "validation_failed", issues: parsed.issues }),
    };
  }
  const result = spec.runAt(parsed.value, BODY_PATH);
  if (result.ok) {
    return { issues: NO_ISSUES, value: result.value };
  }
  return { issues: result.issues };
}
