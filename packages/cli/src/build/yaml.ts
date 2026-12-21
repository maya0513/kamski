interface YamlLine {
  indent: number;
  text: string;
  lineNo: number;
}

interface Parser {
  lines: YamlLine[];
  file: string;
}

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/u;
const NUMBER_PATTERN = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const PLAIN_FORBIDDEN_START = new Set("&*!|>%@`[]{},#".split(""));

function yamlError(file: string, lineNo: number, message: string): Error {
  return new Error(`yaml: ${message} (${file} line ${lineNo})`);
}

function stripComment(text: string): string {
  const hash = text.indexOf("#");
  if (hash === -1) {
    return text.trimEnd();
  }
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quote === '"') {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
    } else if (quote === "'") {
      if (ch === "'") {
        if (text.charAt(i + 1) === "'") {
          i += 1;
        } else {
          quote = null;
        }
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || text.charAt(i - 1) === " ")) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

function toLines(source: string, file: string): YamlLine[] {
  const lines: YamlLine[] = [],
    rawLines = source.split("\n");
  for (const [index, raw] of rawLines.entries()) {
    const lineNo = index + 1,
      withoutCr = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    let indent = 0;
    while (withoutCr.charAt(indent) === " ") {
      indent += 1;
    }
    if (indent < withoutCr.length) {
      const text = stripComment(withoutCr.slice(indent));
      if (text !== "") {
        if (text.startsWith("\t")) {
          throw yamlError(file, lineNo, "indentation must use spaces: tabs are not supported");
        }
        lines.push({ indent, text, lineNo });
      }
    }
  }
  return lines;
}

function parseJsonStringToken(token: string): unknown {
  try {
    const parsed: unknown = JSON.parse(token);
    return parsed;
  } catch {
    return undefined;
  }
}

function parseScalar(token: string, file: string, lineNo: number): unknown {
  if (token.startsWith('"')) {
    const parsed = parseJsonStringToken(token);
    if (typeof parsed !== "string") {
      throw yamlError(
        file,
        lineNo,
        "the double-quoted string is not closed or carries an invalid escape",
      );
    }
    return parsed;
  }
  if (token.startsWith("'")) {
    if (token.length < 2 || !token.endsWith("'")) {
      throw yamlError(file, lineNo, "the single-quoted string is not closed");
    }
    return token.slice(1, -1).replaceAll("''", "'");
  }
  const first = token.charAt(0);
  if (PLAIN_FORBIDDEN_START.has(first)) {
    throw yamlError(
      file,
      lineNo,
      `unsupported YAML construct starting with "${first}": write the value as a quoted string or as block mapping and sequence lines`,
    );
  }
  if (token === "true") {
    return true;
  }
  if (token === "false") {
    return false;
  }
  if (token === "null" || token === "~") {
    return null;
  }
  if (
    ((first >= "0" && first <= "9") || first === "-" || first === ".") &&
    NUMBER_PATTERN.test(token)
  ) {
    return Number(token);
  }
  if (token.includes(": ")) {
    throw yamlError(file, lineNo, 'plain scalars must not contain ": ": quote the value');
  }
  return token;
}

interface ParsedBlock {
  value: unknown;
  next: number;
}

function splitKey(
  text: string,
  file: string,
  lineNo: number,
): { key: string; rest: string } | null {
  const colon = text.indexOf(":");
  if (colon === -1) {
    return null;
  }
  const key = text.slice(0, colon);
  if (!KEY_PATTERN.test(key)) {
    return null;
  }
  const after = text.slice(colon + 1);
  if (after !== "" && !after.startsWith(" ")) {
    throw yamlError(file, lineNo, 'expected a space after ":" in "key: value"');
  }
  return { key, rest: after.trim() };
}

function isSequenceItem(text: string): boolean {
  return text === "-" || text.startsWith("- ");
}

function parseBlock(args: {
  parser: Parser;
  start: number;
  indent: number;
  first: YamlLine;
}): ParsedBlock {
  const { parser, start, indent, first } = args;
  if (isSequenceItem(first.text)) {
    return parseSequence({ parser, start, indent, underKey: false });
  }
  if (splitKey(first.text, parser.file, first.lineNo) !== null) {
    return parseMapping(parser, start, indent);
  }
  const next = parser.lines[start + 1];
  if (next !== undefined && next.indent >= indent) {
    throw yamlError(
      parser.file,
      next.lineNo,
      "a scalar document is a single line: remove the extra lines, or write a mapping",
    );
  }
  return { value: parseScalar(first.text, parser.file, first.lineNo), next: start + 1 };
}

function parseMapping(parser: Parser, start: number, indent: number): ParsedBlock {
  const map: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  let i = start;
  let line = parser.lines[i];
  while (line !== undefined && line.indent >= indent) {
    if (line.indent > indent) {
      throw yamlError(
        parser.file,
        line.lineNo,
        "indentation does not match the surrounding block: align this line with its siblings",
      );
    }
    const entry = splitKey(line.text, parser.file, line.lineNo);
    if (entry === null) {
      throw yamlError(parser.file, line.lineNo, 'expected a "key: value" line');
    }
    if (Object.hasOwn(map, entry.key)) {
      throw yamlError(
        parser.file,
        line.lineNo,
        `duplicate key "${entry.key}": keep one of the two entries`,
      );
    }
    if (entry.rest === "") {
      const nested = parser.lines[i + 1];
      const sameIndentSequence =
        nested === undefined ? false : nested.indent === indent && isSequenceItem(nested.text);
      if (nested === undefined || (nested.indent <= indent && !sameIndentSequence)) {
        throw yamlError(
          parser.file,
          line.lineNo,
          `key "${entry.key}" has no value: write a value after ":", or nest a block under it`,
        );
      }
      const parsed = sameIndentSequence
        ? parseSequence({ parser, start: i + 1, indent, underKey: true })
        : parseBlock({ parser, start: i + 1, indent: nested.indent, first: nested });
      map[entry.key] = parsed.value;
      i = parsed.next;
    } else {
      map[entry.key] = parseScalar(entry.rest, parser.file, line.lineNo);
      i += 1;
    }
    line = parser.lines[i];
  }
  return { value: map, next: i };
}

function parseSequence(args: {
  parser: Parser;
  start: number;
  indent: number;
  underKey: boolean;
}): ParsedBlock {
  const { parser, start, indent, underKey } = args;
  const items: unknown[] = [];
  let i = start;
  let line = parser.lines[i];
  while (line !== undefined && line.indent >= indent) {
    if (line.indent > indent) {
      throw yamlError(
        parser.file,
        line.lineNo,
        "indentation does not match the surrounding block: align this line with its siblings",
      );
    }
    if (!isSequenceItem(line.text)) {
      if (underKey) {
        break;
      }
      throw yamlError(parser.file, line.lineNo, 'expected a "- " sequence item');
    }
    const rest = line.text === "-" ? "" : line.text.slice(2).trim();
    if (rest === "") {
      const nested = parser.lines[i + 1];
      if (nested === undefined || nested.indent <= indent) {
        throw yamlError(
          parser.file,
          line.lineNo,
          'sequence item has no value: write a value after "-", or nest a block under it',
        );
      }
      const parsed = parseBlock({ parser, start: i + 1, indent: nested.indent, first: nested });
      items.push(parsed.value);
      i = parsed.next;
    } else if (splitKey(rest, parser.file, line.lineNo) === null) {
      items.push(parseScalar(rest, parser.file, line.lineNo));
      i += 1;
    } else {
      parser.lines[i] = { indent: indent + 2, text: rest, lineNo: line.lineNo };
      const parsed = parseMapping(parser, i, indent + 2);
      items.push(parsed.value);
      i = parsed.next;
    }
    line = parser.lines[i];
  }
  return { value: items, next: i };
}

export function parseYaml(source: string, file: string): unknown {
  let lines = toLines(source, file);
  const [first] = lines;
  if (first?.text === "---" && first.indent === 0) {
    lines = lines.slice(1);
  }
  const [head] = lines;
  if (head === undefined) {
    throw yamlError(file, 1, "the document is empty: write a mapping, a sequence, or a scalar");
  }
  const parser: Parser = { lines, file };
  const parsed = parseBlock({ parser, start: 0, indent: head.indent, first: head });
  const rest = lines[parsed.next];
  if (rest !== undefined) {
    throw yamlError(
      file,
      rest.lineNo,
      "indentation does not match the surrounding block: align this line with its siblings",
    );
  }
  return parsed.value;
}
