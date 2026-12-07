import { isMultipartBody, json, type RuntimeInputSpec } from "./endpoint.ts";
import type { Issue, Result, Schema } from "../validation/validator.ts";

/** 本文の読み取り結果。検証の論点は issues に集め、即時応答は response に分ける。 */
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
    // JSON.parse の結果は、ts-reset により unknown として得られる。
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

/**
 * UTF-8 バイト長が上限を超えるかの判定。本文全体の再エンコードは、
 * 文字数だけで決着する範囲では省く。1コードユニットは UTF-8 で
 * 1〜3バイトになるため、文字数 > 上限なら確実に超過し、
 * 文字数×3 ≦ 上限なら確実に範囲内である。その間にある場合だけ
 * 実際にエンコードして測る（結果は従来と完全に同じになる）。
 */
function utf8LengthExceeds(text: string, limit: number): boolean {
  if (text.length > limit) {
    return true;
  }
  if (text.length * 3 <= limit) {
    return false;
  }
  return bodyEncoder.encode(text).length > limit;
}

/**
 * 本文のサイズ上限の事前判定。Content-Length が宣言されていて
 * 上限を超えるなら、本文を読まずに落とすための確認である。
 * 宣言がない（chunked 等）場合は、読み終わった実量で判定する。
 */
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

async function readFormData(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

/**
 * Multipart の本文を読む。フォームデータの項目（文字列か File）を
 * レコードにし（同じ名前が複数あれば最初の一つ）、内側のスキーマ
 * で検証する。実量（文字列のバイト数とファイルのサイズの合計）が
 * 上限を超えたら 413 に倒す。
 */
async function readMultipartValue(
  schema: Schema<unknown>,
  request: Request,
  maxBodyBytes: number,
): Promise<BodyOutcome> {
  const form = await readFormData(request);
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
  const record: Record<string, unknown> = {};
  let totalBytes = 0;
  for (const [name, value] of form.entries()) {
    totalBytes += typeof value === "string" ? bodyEncoder.encode(value).length : value.size;
    if (!Object.hasOwn(record, name)) {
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
  // サイズ上限は本文を読む場所（検証の段）で効かせる。関所の
  // 順序（アクセス確認→requirement→検証）は変えない。
  if (contentLengthExceeds(request, maxBodyBytes)) {
    return { issues: [], response: payloadTooLarge() };
  }
  if (isMultipartBody(spec)) {
    return readMultipartValue(spec.schema, request, maxBodyBytes);
  }
  const text = await request.text();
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
