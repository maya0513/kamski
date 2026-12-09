import { isMultipartBody, json, type RuntimeInputSpec } from "./endpoint.ts";
import { arrayFieldKeys } from "../routing/match.ts";
import type { Issue, Result, Schema } from "../validation/schema.ts";

export interface BodyOutcome {
  value?: unknown;
  response?: Response;
  issues: Issue[];
}

function parseJsonText(text: string): Result<unknown> {
  if (text.trim() === "") {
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

function utf8LengthExceeds(text: string, limit: number): boolean {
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

interface ChunkSink {
  chunks: Uint8Array[];
  total: number;
  limit: number;
}

async function readBodyCapped(request: Request, limit: number): Promise<CappedBody> {
  const { body } = request;
  if (body === null) {
    return { kind: "unavailable" };
  }
  const capped = await readChunks(body.getReader(), { chunks: [], limit, total: 0 });
  return capped;
}

async function readChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  sink: ChunkSink,
): Promise<CappedBody> {
  const step = await reader.read();
  if (step.done) {
    const bytes = new Uint8Array(sink.total);
    let offset = 0;
    for (const chunk of sink.chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, kind: "bytes" };
  }
  sink.total += step.value.byteLength;
  if (sink.total > sink.limit) {
    return { kind: "exceeded" };
  }
  sink.chunks.push(step.value);
  return readChunks(reader, sink);
}

async function readFormData(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

function formDataRequest(request: Request, bytes: Uint8Array<ArrayBuffer>): Request {
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType !== null) {
    headers.set("content-type", contentType);
  }
  return new Request(request.url, { body: bytes, headers, method: request.method });
}

async function readMultipartValue(
  schema: Schema<unknown>,
  request: Request,
  maxBodyBytes: number,
): Promise<BodyOutcome> {
  const capped = await readBodyCapped(request, maxBodyBytes);
  if (capped.kind === "exceeded") {
    return { issues: [], response: payloadTooLarge() };
  }
  const form = await readFormData(
    capped.kind === "bytes" ? formDataRequest(request, capped.bytes) : request,
  );
  if (form === null) {
    return {
      issues: [],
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
        record[name] = [value];
      }
    } else if (!Object.hasOwn(record, name)) {
      record[name] = value;
    }
  }
  if (totalBytes > maxBodyBytes) {
    return { issues: [], response: payloadTooLarge() };
  }
  const result = schema.runAt(record, ["body"]);
  if (result.ok) {
    return { issues: [], value: result.value };
  }
  return { issues: result.issues };
}

export async function readBodyValue(
  spec: RuntimeInputSpec["body"],
  request: Request,
  maxBodyBytes: number,
): Promise<BodyOutcome> {
  if (spec === undefined) {
    return { issues: [] };
  }
  if (contentLengthExceeds(request, maxBodyBytes)) {
    return { issues: [], response: payloadTooLarge() };
  }
  if (isMultipartBody(spec)) {
    return readMultipartValue(spec.schema, request, maxBodyBytes);
  }
  const capped = await readBodyCapped(request, maxBodyBytes);
  if (capped.kind === "exceeded") {
    return { issues: [], response: payloadTooLarge() };
  }
  const text =
    capped.kind === "bytes" ? new TextDecoder().decode(capped.bytes) : await request.text();
  if (utf8LengthExceeds(text, maxBodyBytes)) {
    return { issues: [], response: payloadTooLarge() };
  }
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return {
      issues: [],
      response: json(400, { error: "validation_failed", issues: parsed.issues }),
    };
  }
  const result = spec.runAt(parsed.value, ["body"]);
  if (result.ok) {
    return { issues: [], value: result.value };
  }
  return { issues: result.issues };
}
