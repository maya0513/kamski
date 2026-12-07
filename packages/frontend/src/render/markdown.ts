/**
 * Markdown ページ：routes/ に置いた .md ファイルをページにする。
 *
 * 習った相手：Astro（routes に .md を置くとページになり、frontmatter が
 * メタ情報を持つ）。ただし frontmatter の文法は YAML 全体ではなく、
 * 検証できる小さな部分集合（スカラと1段のマップだけ）に絞り、対応する
 * フィールドも title / meta / prerender と、layout へ渡す data に限る。
 * 変換は marked に任せ、独自の構文は足さない。
 */
import { marked } from "marked";
import { h, type ComponentType } from "preact";
import type { PageMeta, RouteModule } from "../routing/manifest.ts";

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/u;

/**
 * Frontmatter を本文と分ける。先頭が `---` の行でなければ frontmatter
 * なしとして全体を本文とする。文法の外にある書き方は、行番号つきの
 * エラーで止める（黙って解釈を変えない）。
 */
export function parseFrontmatter(source: string, file?: string): Frontmatter {
  const lines = source.split("\n");
  if (lines[0] !== "---") {
    return { data: {}, body: source };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---") {
      end = i;
      break;
    }
  }
  if (end === -1) {
    throw frontmatterError(file, 1, "frontmatter is not closed by ---");
  }
  const data = parseBlock(lines.slice(1, end), file, 2);
  return { data, body: lines.slice(end + 1).join("\n") };
}

function parseBlock(
  lines: string[],
  file: string | undefined,
  firstLine: number,
): Record<string, unknown> {
  const parseEntryAt = (i: number, raw: string): ParsedEntry => {
    const lineNo = firstLine + i;
    const { key, rest } = splitKey(raw, file, lineNo);
    if (rest !== "") {
      return { key, value: parseScalar(rest, file, lineNo), lineNo, next: i + 1 };
    }
    const nested: string[] = [];
    let j = i + 1;
    for (const next of lines.slice(i + 1)) {
      if (!next.startsWith("  ") || next.startsWith("   ")) {
        break;
      }
      nested.push(next.slice(2));
      j += 1;
    }
    if (nested.length === 0) {
      throw frontmatterError(file, lineNo, `key "${key}" has no value`);
    }
    return { key, value: parseNested(nested, file, lineNo + 1), lineNo, next: j };
  };
  const data: Record<string, unknown> = {};
  let skipUntil = 0;
  for (const [i, raw] of lines.entries()) {
    if (i >= skipUntil) {
      if (raw.trim() === "") {
        // 空行は読み飛ばす。
      } else if (raw.startsWith(" ") || raw.startsWith("\t")) {
        throw frontmatterError(file, firstLine + i, "unexpected indentation");
      } else {
        const entry = parseEntryAt(i, raw);
        if (entry.key in data) {
          throw frontmatterError(file, entry.lineNo, `duplicate key "${entry.key}"`);
        }
        data[entry.key] = entry.value;
        skipUntil = entry.next;
      }
    }
  }
  return data;
}

interface ParsedEntry {
  key: string;
  value: unknown;
  lineNo: number;
  next: number;
}

function parseNested(
  lines: string[],
  file: string | undefined,
  firstLine: number,
): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  for (const [offset, raw] of lines.entries()) {
    if (raw.trim() !== "") {
      const lineNo = firstLine + offset;
      const { key, rest } = splitKey(raw, file, lineNo);
      if (key in map) {
        throw frontmatterError(file, lineNo, `duplicate key "${key}"`);
      }
      if (rest === "") {
        throw frontmatterError(file, lineNo, "frontmatter maps nest at most one level");
      }
      map[key] = parseScalar(rest, file, lineNo);
    }
  }
  return map;
}

function splitKey(
  raw: string,
  file: string | undefined,
  lineNo: number,
): { key: string; rest: string } {
  const colon = raw.indexOf(":");
  const key = colon === -1 ? "" : raw.slice(0, colon);
  if (!KEY_PATTERN.test(key)) {
    throw frontmatterError(file, lineNo, `expected "key: value", got "${raw}"`);
  }
  const after = raw.slice(colon + 1);
  if (after !== "" && !after.startsWith(" ")) {
    throw frontmatterError(file, lineNo, `expected a space after ":" in "${raw}"`);
  }
  return { key, rest: after.trim() };
}

function parseScalar(token: string, file: string | undefined, lineNo: number): unknown {
  if (token.startsWith('"')) {
    return parseJsonString(token, file, lineNo);
  }
  if (token.startsWith("'")) {
    if (token.length < 2 || !token.endsWith("'")) {
      throw frontmatterError(file, lineNo, `invalid single-quoted string: ${token}`);
    }
    return token.slice(1, -1).replaceAll("''", "'");
  }
  if (token === "true") {
    return true;
  }
  if (token === "false") {
    return false;
  }
  if (NUMBER_PATTERN.test(token)) {
    return Number(token);
  }
  if (token.startsWith("[") || token.startsWith("{")) {
    throw frontmatterError(file, lineNo, "lists and inline maps are not supported in frontmatter");
  }
  return token;
}

function parseJsonString(token: string, file: string | undefined, lineNo: number): string {
  const attempt = (): unknown => {
    try {
      return JSON.parse(token);
    } catch {
      return undefined;
    }
  };
  const parsed = attempt();
  if (typeof parsed !== "string") {
    throw frontmatterError(file, lineNo, `invalid double-quoted string: ${token}`);
  }
  return parsed;
}

function frontmatterError(file: string | undefined, line: number, message: string): Error {
  const where = file === undefined ? `line ${line}` : `${file} line ${line}`;
  return new Error(`frontmatter: ${message} (${where})`);
}

/** Markdown 本文を HTML にする。GFM は marked のデフォルトどおり有効。 */
export function renderMarkdown(body: string): string {
  return marked.parse(body, { async: false });
}

/**
 * Markdown ファイルの内容からルートモジュールを作る。生成エントリが
 * `?raw` で読み込んだソースを受け取る口で、title / meta / prerender は
 * frontmatter の同名フィールドから、data は frontmatter 全体になる。
 * 本文の HTML は div の中身としてそのまま出す（コンポーネントの戻り値
 * として HTML 文字列を返す手段が Preact にはないため）。
 */
export function markdownRoute(source: string, file?: string): RouteModule {
  const { data, body } = parseFrontmatter(source, file);
  const html = renderMarkdown(body);
  const MarkdownPage: ComponentType<Record<string, unknown>> = () =>
    h("div", { dangerouslySetInnerHTML: { __html: html } });
  const mod: RouteModule = { data, default: MarkdownPage };
  if (data.title !== undefined) {
    if (typeof data.title !== "string") {
      throw new TypeError(`frontmatter: title must be a string (${whereOf(file)})`);
    }
    mod.title = data.title;
  }
  if (data.meta !== undefined) {
    mod.meta = pageMetaFrom(data.meta, file);
  }
  if (data.prerender !== undefined) {
    if (typeof data.prerender !== "boolean") {
      throw new TypeError(`frontmatter: prerender must be a boolean (${whereOf(file)})`);
    }
    mod.prerender = data.prerender;
  }
  return mod;
}

function pageMetaFrom(value: unknown, file: string | undefined): PageMeta {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`frontmatter: meta must be a map (${whereOf(file)})`);
  }
  const meta: PageMeta = {};
  for (const [key, field] of Object.entries(value)) {
    if (key !== "description" && key !== "image") {
      throw new Error(`frontmatter: unknown meta field "${key}" (${whereOf(file)})`);
    }
    if (typeof field !== "string") {
      throw new TypeError(`frontmatter: meta.${key} must be a string (${whereOf(file)})`);
    }
    if (key === "description") {
      meta.description = field;
    } else {
      meta.image = field;
    }
  }
  return meta;
}

function whereOf(file: string | undefined): string {
  return file ?? "frontmatter";
}
