import { isMultipartBody, json, type RuntimeInputSpec } from "./endpoint.ts";
import { mediaEssence, setOwn } from "@kamski-js/validation/internal";
import { validationMessage, type Issue, type Result, type Schema } from "@kamski-js/validation";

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
          message: validationMessage("invalid_json", { field: "body" }),
          params: { field: "body" },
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

const DRAIN_LIMIT_BYTES = 1_048_576;

const DRAIN_TIMEOUT_MS = 500;

async function drainRemainder(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
): Promise<void> {
  const bound = Math.min(limit, DRAIN_LIMIT_BYTES);
  let drained = 0;
  for (;;) {
    const timerState: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined };
    const step = await Promise.race([
      reader.read().catch(() => null),
      new Promise<null>((resolvePromise) => {
        timerState.timer = setTimeout(() => {
          resolvePromise(null);
        }, DRAIN_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timerState.timer);
    if (step === null) {
      await reader.cancel().catch(() => null);
      return;
    }
    if (step.done) {
      return;
    }
    drained += step.value.byteLength;
    if (drained > bound) {
      await reader.cancel();
      return;
    }
  }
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
      await drainRemainder(reader, limit);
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

export interface BodyLimits {
  arrayKeys: ReadonlySet<string>;
  maxBodyBytes: number;
}

async function readMultipartValue(
  schema: Schema<unknown>,
  request: Request,
  limits: BodyLimits,
): Promise<BodyOutcome> {
  const { arrayKeys, maxBodyBytes } = limits;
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
            message: validationMessage("invalid_form_data", { field: "body" }),
            params: { field: "body" },
          },
        ],
      }),
    };
  }
  const record: Record<string, unknown> = {};
  let upperBytes = 0;
  for (const [name, value] of form.entries()) {
    upperBytes += typeof value === "string" ? value.length * 3 : value.size;
    if (arrayKeys.has(name)) {
      const existing = record[name];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        setOwn(record, name, [value]);
      }
    } else if (!Object.hasOwn(record, name)) {
      setOwn(record, name, value);
    }
  }
  if (upperBytes > maxBodyBytes) {
    let totalBytes = 0;
    for (const [, value] of form.entries()) {
      totalBytes += typeof value === "string" ? bodyEncoder.encode(value).length : value.size;
    }
    if (totalBytes > maxBodyBytes) {
      return { issues: NO_ISSUES, response: payloadTooLarge() };
    }
  }
  const result = schema.runAt(record, BODY_PATH);
  if (result.ok) {
    return { issues: NO_ISSUES, value: result.value };
  }
  return { issues: result.issues };
}

function unsupportedMediaType(): Response {
  return json(415, { error: "unsupported_media_type" });
}

export async function readBodyValue(
  spec: RuntimeInputSpec["body"],
  request: Request,
  limits: BodyLimits,
): Promise<BodyOutcome> {
  const { maxBodyBytes } = limits;
  if (spec === undefined) {
    return { issues: NO_ISSUES };
  }
  if (contentLengthExceeds(request, maxBodyBytes)) {
    return { issues: NO_ISSUES, response: payloadTooLarge() };
  }
  if (isMultipartBody(spec)) {
    if (mediaEssence(request.headers.get("content-type")) !== "multipart/form-data") {
      return { issues: NO_ISSUES, response: unsupportedMediaType() };
    }
    return readMultipartValue(spec.schema, request, limits);
  }
  const type = mediaEssence(request.headers.get("content-type"));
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
