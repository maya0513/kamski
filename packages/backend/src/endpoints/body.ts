import { isMultipartBody } from "@kamski-js/core";
import type { Issue, Schema } from "@kamski-js/validation";
import { json } from "./json.ts";
import type { InputSpec } from "./endpoint-options.ts";

export interface BodyOutcome {
  issues: Issue[];
  response: Response | null;
  value: unknown;
}

export function issueOutcome(issues: Issue[]): BodyOutcome {
  return { issues, response: null, value: undefined };
}

export function responseOutcome(response: Response): BodyOutcome {
  return { issues: [], response, value: undefined };
}

export function mediaEssence(contentType: string | null): string {
  if (contentType === null) {
    return "";
  }
  const semicolon = contentType.indexOf(";");
  return (semicolon === -1 ? contentType : contentType.slice(0, semicolon)).trim().toLowerCase();
}

export async function readBodyBytes(
  request: Request,
  maxBodyBytes: number,
): Promise<{ bytes: Uint8Array } | { response: Response }> {
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength.trim()) &&
    Number(declaredLength) > maxBodyBytes
  ) {
    await drainBody(request, maxBodyBytes);
    return { response: json(413, { error: "payload_too_large" }) };
  }
  if (request.body === null) {
    if (typeof request.arrayBuffer === "function") {
      try {
        const bytes = new Uint8Array(await request.arrayBuffer());
        return bytes.length > maxBodyBytes
          ? { response: json(413, { error: "payload_too_large" }) }
          : { bytes };
      } catch {
        return { bytes: new Uint8Array(0) };
      }
    }
    return { bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.length;
      if (total > maxBodyBytes) {
        await drainReader(reader, maxBodyBytes);
        return { response: json(413, { error: "payload_too_large" }) };
      }
      chunks.push(value);
    }
  } catch {
    return { response: json(413, { error: "payload_too_large" }) };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes };
}

async function drainBody(request: Request, maxBodyBytes: number): Promise<void> {
  if (request.body === null) {
    return;
  }
  await drainReader(request.body.getReader(), maxBodyBytes);
}

async function drainReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBodyBytes: number,
): Promise<void> {
  let drained = 0;
  try {
    for (;;) {
      let cancelPromise: Promise<void> | undefined;
      const timer = setTimeout(() => {
        cancelPromise = reader.cancel();
      }, 250);
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } finally {
        clearTimeout(timer);
      }
      if (cancelPromise !== undefined) {
        await cancelPromise;
        return;
      }
      const { done, value } = result;
      if (done) {
        return;
      }
      drained += value.length;
      if (drained > maxBodyBytes) {
        await reader.cancel();
        return;
      }
    }
  } catch {
    // The drain outcome does not change the refusal.
  }
}

export function decodedTooLarge(text: string, maxBodyBytes: number): boolean {
  return new TextEncoder().encode(text).length > maxBodyBytes;
}

export function validateBody(schema: Schema<unknown>, value: unknown): BodyOutcome {
  const result = schema.runAt(value, ["body"]);
  return result.ok
    ? { issues: [], response: null, value: result.value }
    : issueOutcome(result.issues);
}

export function formRecord(
  entries: Iterable<readonly [string, FormDataEntryValue]>,
  arrayKeys: ReadonlySet<string>,
  schema: Schema<unknown>,
): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  const optionalCoerce = optionalCoerceKeys(schema);
  for (const [name, value] of entries) {
    if (value === "" && optionalCoerce.has(name) && !arrayKeys.has(name)) {
      continue;
    }
    if (arrayKeys.has(name)) {
      const existing = record[name];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        record[name] = [value];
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
  return record;
}

function optionalCoerceKeys(schema: Schema<unknown>): Set<string> {
  const keys = new Set<string>();
  if (schema.description?.kind !== "object") {
    return keys;
  }
  for (const [name, field] of Object.entries(schema.description.shape)) {
    if (
      field.kind === "optional" &&
      (field.inner.kind === "coerce-number" || field.inner.kind === "coerce-boolean")
    ) {
      keys.add(name);
    }
  }
  return keys;
}

function emptyFileOmitted(
  entries: [string, FormDataEntryValue][],
  arrayKeys: ReadonlySet<string>,
): [string, FormDataEntryValue][] {
  return entries.filter(([name, value]) => {
    if (arrayKeys.has(name)) {
      return true;
    }
    return !(typeof value === "object" && value.name === "" && value.size === 0);
  });
}

export function bodyMediaTypeAccepted(body: InputSpec["body"], request: Request): boolean {
  const essence = mediaEssence(request.headers.get("content-type"));
  if (isMultipartBody(body)) {
    return essence === "multipart/form-data";
  }
  return (
    essence === "application/json" ||
    /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+\+json$/u.test(essence)
  );
}

export async function parseBodyBytes(
  body: InputSpec["body"],
  bytes: Uint8Array,
  request: Request,
  options: { arrayKeys: ReadonlySet<string>; maxBodyBytes: number },
): Promise<BodyOutcome> {
  if (body === undefined) {
    return { issues: [], response: null, value: undefined };
  }
  if (!bodyMediaTypeAccepted(body, request)) {
    if (bytes.length === 0 && !isMultipartBody(body)) {
      return parseJsonBody(body as never, bytes, options.maxBodyBytes);
    }
    return responseOutcome(json(415, { error: "unsupported_media_type" }));
  }
  if (isMultipartBody(body)) {
    return parseMultipart(body.schema, bytes, request, options);
  }
  return parseJsonBody(body as never, bytes, options.maxBodyBytes);
}

export async function readBodyValue(
  body: InputSpec["body"],
  request: Request,
  options: { arrayKeys: ReadonlySet<string>; maxBodyBytes: number },
): Promise<BodyOutcome> {
  if (body === undefined) {
    return { issues: [], response: null, value: undefined };
  }
  const read = await readBodyBytes(request, options.maxBodyBytes);
  if ("response" in read) {
    return responseOutcome(read.response);
  }
  return parseBodyBytes(body, read.bytes, request, options);
}

async function parseMultipart(
  schema: Schema<unknown>,
  bytes: Uint8Array,
  request: Request,
  options: { arrayKeys: ReadonlySet<string>; maxBodyBytes: number },
): Promise<BodyOutcome> {
  let form: FormData;
  try {
    if (bytes.length === 0 && typeof request.formData === "function") {
      form = await request.formData();
      return finishMultipart(schema, form, options);
    }
    form = await new Request(request.url, {
      body: bytes as BodyInit,
      headers: { "content-type": request.headers.get("content-type") as string },
      method: "POST",
    }).formData();
  } catch {
    return issueOutcome([
      {
        code: "invalid_form_data",
        message: "body must be valid form data",
        params: { field: "body" },
        path: ["body"],
      },
    ]);
  }
  return finishMultipart(schema, form, options);
}

function finishMultipart(
  schema: Schema<unknown>,
  form: FormData,
  options: { arrayKeys: ReadonlySet<string>; maxBodyBytes: number },
): BodyOutcome {
  const entries = emptyFileOmitted([...form.entries()], options.arrayKeys);
  let decodedBytes = 0;
  for (const [, value] of entries) {
    decodedBytes += typeof value === "string" ? new TextEncoder().encode(value).length : value.size;
  }
  if (decodedBytes > options.maxBodyBytes) {
    return responseOutcome(json(413, { error: "payload_too_large" }));
  }
  return validateBody(schema, formRecord(entries, options.arrayKeys, schema));
}

export function parseJsonBody(
  schema: Schema<unknown>,
  bytes: Uint8Array,
  maxBodyBytes: number,
): BodyOutcome {
  const text = new TextDecoder().decode(bytes);
  if (decodedTooLarge(text, maxBodyBytes)) {
    return responseOutcome(json(413, { error: "payload_too_large" }));
  }
  if (text.trim() === "") {
    return validateBody(schema, undefined);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return issueOutcome([
      {
        code: "invalid_json",
        message: "body must be valid JSON",
        params: { field: "body" },
        path: ["body"],
      },
    ]);
  }
  return validateBody(schema, parsed);
}

export { parseWebhookBytes, readWebhookBodyValue, verifyWebhookSignature } from "./body-webhook.ts";
