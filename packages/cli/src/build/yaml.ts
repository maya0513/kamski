interface YamlLine {
  content: string;
  indent: number;
  line: number;
}

interface Parser {
  file: string;
  index: number;
  lines: YamlLine[];
}

function fail(parser: Parser, line: number, message: string): never {
  throw new Error(`${message} (${parser.file} line ${line})`);
}

function significantLines(source: string, file: string): YamlLine[] {
  const lines: YamlLine[] = [];
  const rawLines = source.split("\n");
  for (const [offset, raw] of rawLines.entries()) {
    const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const leading = /^[ \t]*/u.exec(text)?.[0] ?? "";
    if (leading.includes("\t")) {
      throw new Error(
        `indentation must use spaces: tabs are not supported (${file} line ${offset + 1})`,
      );
    }
    const content = text.slice(leading.length).trimEnd();
    if (content === "" || content.startsWith("#")) {
      continue;
    }
    lines.push({ content, indent: leading.length, line: offset + 1 });
  }
  return lines;
}

function stripComment(text: string): string {
  return text.replace(/\s+#.*$/u, "").trimEnd();
}

function parseDoubleQuoted(parser: Parser, line: number, text: string): string {
  let value = "";
  let index = 1;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === '"') {
      return value;
    }
    if (char === "\\") {
      const next = text[index + 1] ?? "";
      const escapes: Record<string, string> = {
        '"': '"',
        "\\": "\\",
        "/": "/",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
      };
      if (next === "u") {
        value += String.fromCodePoint(Number.parseInt(text.slice(index + 2, index + 6), 16));
        index += 6;
      } else {
        value += escapes[next] ?? next;
        index += 2;
      }
    } else {
      value += char;
      index += 1;
    }
  }
  return fail(parser, line, "the double-quoted string is not closed");
}

function parseSingleQuoted(parser: Parser, line: number, text: string): string {
  let value = "";
  let index = 1;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === "'") {
      if (text[index + 1] === "'") {
        value += "'";
        index += 2;
      } else {
        return value;
      }
    } else {
      value += char;
      index += 1;
    }
  }
  return fail(parser, line, "the single-quoted string is not closed");
}

const NUMBER = /^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/u;
const UNSUPPORTED = new Set(["[", "{", "|", ">", "*", "&", "!", "%", "@", "`"]);

function parseScalar(parser: Parser, line: number, rawText: string): unknown {
  const text = rawText.trim();
  if (text.startsWith('"')) {
    return parseDoubleQuoted(parser, line, text);
  }
  if (text.startsWith("'")) {
    return parseSingleQuoted(parser, line, text);
  }
  const plain = stripComment(text);
  const first = plain[0] ?? "";
  if (UNSUPPORTED.has(first)) {
    fail(parser, line, `unsupported YAML construct starting with "${first}"`);
  }
  if (plain.includes(": ")) {
    fail(parser, line, 'plain scalars must not contain ": "');
  }
  if (plain === "true") {
    return true;
  }
  if (plain === "false") {
    return false;
  }
  if (plain === "null" || plain === "~") {
    return null;
  }
  if (NUMBER.test(plain)) {
    return Number(plain);
  }
  return plain;
}

function splitKey(parser: Parser, line: YamlLine): { key: string; rest: string } | null {
  const { content } = line;
  if (content.startsWith('"') || content.startsWith("'")) {
    const key = parseScalar(parser, line.line, content) as string;
    const after = content.slice(content.indexOf(content[0] ?? "", 1) + 1);
    if (!after.startsWith(":")) {
      return null;
    }
    return { key, rest: after.slice(1) };
  }
  const colon = content.indexOf(":");
  if (colon === -1) {
    return null;
  }
  const key = content.slice(0, colon);
  if (key === "" || /\s/u.test(key)) {
    return null;
  }
  return { key: key.trim(), rest: content.slice(colon + 1) };
}

function peek(parser: Parser): YamlLine | undefined {
  return parser.lines[parser.index];
}

function parseBlock(parser: Parser, indent: number, nested: boolean): unknown {
  const first = peek(parser);
  if (first === undefined || first.indent < indent) {
    return undefined;
  }
  if (first.indent > indent) {
    fail(parser, first.line, "indentation does not match the surrounding block");
  }
  if (first.content === "-" || first.content.startsWith("- ")) {
    return parseSequence(parser, indent, nested);
  }
  if (splitKey(parser, first) !== null) {
    return parseMapping(parser, indent);
  }
  parser.index += 1;
  const value = parseScalar(parser, first.line, first.content);
  const next = peek(parser);
  if (next !== undefined && next.indent >= indent) {
    if (!nested && next.indent === indent) {
      fail(parser, next.line, "a scalar document is a single line");
    }
    fail(parser, next.line, "indentation does not match the surrounding block");
  }
  return value;
}

function parseMapping(parser: Parser, indent: number): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (;;) {
    const line = peek(parser);
    if (line === undefined || line.indent < indent) {
      return result;
    }
    if (line.indent > indent) {
      fail(parser, line.line, "indentation does not match the surrounding block");
    }
    const split = splitKey(parser, line);
    if (split === null) {
      fail(parser, line.line, 'expected a "key: value" line');
    }
    if (Object.hasOwn(result, split.key)) {
      fail(parser, line.line, `duplicate key "${split.key}": keep one of the two entries`);
    }
    parser.index += 1;
    const rest = /^["']/u.test(split.rest.trim()) ? split.rest.trim() : stripComment(split.rest);
    let value: unknown;
    if (rest === "") {
      const next = peek(parser);
      if (
        next !== undefined &&
        (next.indent > indent ||
          (next.indent === indent && (next.content === "-" || next.content.startsWith("- "))))
      ) {
        value = parseBlock(parser, next.indent, true);
      } else {
        fail(
          parser,
          line.line,
          `key "${split.key}" has no value: write a value after ":", or nest a block under it`,
        );
      }
    } else {
      if (!split.rest.startsWith(" ")) {
        fail(parser, line.line, 'expected a space after ":"');
      }
      value = parseScalar(parser, line.line, rest);
    }
    Object.defineProperty(result, split.key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
}

function parseSequence(parser: Parser, indent: number, nested: boolean): unknown[] {
  const result: unknown[] = [];
  for (;;) {
    const line = peek(parser);
    if (line === undefined || line.indent < indent) {
      return result;
    }
    if (line.indent > indent) {
      fail(parser, line.line, "indentation does not match the surrounding block");
    }
    if (line.content !== "-" && !line.content.startsWith("- ")) {
      if (nested) {
        return result;
      }
      fail(parser, line.line, 'expected a "- " sequence item');
    }
    parser.index += 1;
    const rest = line.content === "-" ? "" : line.content.slice(2).trimStart();
    if (rest === "") {
      const next = peek(parser);
      if (next !== undefined && next.indent > indent) {
        result.push(parseBlock(parser, next.indent, true));
      } else {
        fail(
          parser,
          line.line,
          'sequence item has no value: write a value after "-", or nest a block under it',
        );
      }
    } else if (splitKey(parser, { ...line, content: rest }) === null) {
      result.push(parseScalar(parser, line.line, rest));
    } else {
      const virtual: YamlLine = { content: rest, indent: indent + 2, line: line.line };
      parser.lines.splice(parser.index, 0, virtual);
      result.push(parseMapping(parser, indent + 2));
    }
  }
}

export function parseYaml(source: string, file: string): unknown {
  const lines = significantLines(source, file);
  const parser: Parser = { file, index: 0, lines };
  if (lines[0]?.indent === 0 && lines[0].content === "---") {
    parser.index = 1;
  }
  const first = peek(parser);
  if (first === undefined) {
    fail(parser, 1, "the document is empty: write a mapping, a sequence, or a scalar");
  }
  const value = parseBlock(parser, first.indent, false);
  const rest = peek(parser);
  if (rest !== undefined) {
    fail(parser, rest.line, "indentation does not match the surrounding block");
  }
  return value;
}
