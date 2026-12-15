import { dateFormatter, numberFormatter, pluralRules } from "./format.ts";

export type MessageValues = Record<string, string | number | Date>;

export type MessageNode =
  | { kind: "text"; value: string }
  | { kind: "argument"; name: string }
  | { kind: "number"; name: string; style: string | undefined }
  | { kind: "date"; name: string; style: string | undefined; time: boolean }
  | {
      kind: "choice";
      name: string;
      mode: "plural" | "selectordinal" | "select";
      offset: number;
      options: Map<string, MessageNode[]>;
      other: MessageNode[];
    }
  | { kind: "pound" };

const NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;
const DATE_STYLES = new Set(["short", "medium", "long", "full"]);

class Parser {
  public readonly source: string;
  public pos = 0;

  public constructor(source: string) {
    this.source = source;
  }

  public error(reason: string): Error {
    return new Error(`kamski i18n: invalid message at character ${this.pos}: ${reason}`);
  }

  public peek(): string {
    return this.source.charAt(this.pos);
  }

  public skipSpaces(): void {
    while (this.peek() === " ") {
      this.pos += 1;
    }
  }

  public parseMessage(nested: boolean): MessageNode[] {
    const nodes: MessageNode[] = [];
    let text = "";
    const flush = (): void => {
      if (text.length > 0) {
        nodes.push({ kind: "text", value: text });
        text = "";
      }
    };
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === "}") {
        if (!nested) {
          throw this.error("unmatched }");
        }
        flush();
        return nodes;
      }
      if (ch === "{") {
        flush();
        nodes.push(this.parseArgument());
      } else if (ch === "#") {
        flush();
        nodes.push({ kind: "pound" });
        this.pos += 1;
      } else if (ch === "'") {
        text += this.parseApostrophe();
      } else {
        text += ch;
        this.pos += 1;
      }
    }
    if (nested) {
      throw this.error("unclosed {");
    }
    flush();
    return nodes;
  }

  public parseApostrophe(): string {
    const next = this.source.charAt(this.pos + 1);
    if (next === "'") {
      this.pos += 2;
      return "'";
    }
    if (next !== "{" && next !== "}" && next !== "#" && next !== "|") {
      this.pos += 1;
      return "'";
    }
    this.pos += 1;
    let out = "";
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === "'" && this.source.charAt(this.pos + 1) !== "'") {
        this.pos += 1;
        return out;
      }
      out += ch === "'" ? "'" : ch;
      this.pos += ch === "'" ? 2 : 1;
    }
    return out;
  }

  public readWord(stop: string): string {
    const start = this.pos;
    while (this.pos < this.source.length && !stop.includes(this.peek())) {
      this.pos += 1;
    }
    return this.source.slice(start, this.pos).trim();
  }

  public parseArgument(): MessageNode {
    this.pos += 1;
    this.skipSpaces();
    const name = this.readWord(",}");
    if (!NAME_PATTERN.test(name)) {
      throw this.error(`argument name must be an identifier: ${JSON.stringify(name)}`);
    }
    this.skipSpaces();
    if (this.peek() === "}") {
      this.pos += 1;
      return { kind: "argument", name };
    }
    if (this.peek() !== ",") {
      throw this.error(`expected , or } after argument ${name}`);
    }
    this.pos += 1;
    this.skipSpaces();
    const type = this.readWord(",}");
    this.skipSpaces();
    if (type === "number" || type === "date" || type === "time") {
      const style = this.peek() === "," ? this.readStyle(name) : undefined;
      if (this.peek() !== "}") {
        throw this.error(`unclosed argument ${name}`);
      }
      this.pos += 1;
      if (type === "number") {
        assertNumberStyle(this, style);
        return { kind: "number", name, style };
      }
      if (style !== undefined && !DATE_STYLES.has(style)) {
        throw this.error(`date/time style must be short, medium, long, or full: ${style}`);
      }
      return { kind: "date", name, style, time: type === "time" };
    }
    if (type === "plural" || type === "selectordinal" || type === "select") {
      if (this.peek() !== ",") {
        throw this.error(`${type} argument ${name} must declare options`);
      }
      this.pos += 1;
      return this.parseChoice(name, type);
    }
    throw this.error(`unknown argument type ${JSON.stringify(type)} for ${name}`);
  }

  public readStyle(name: string): string {
    this.pos += 1;
    const style = this.readWord("}");
    if (style.length === 0) {
      throw this.error(`empty style for argument ${name}`);
    }
    return style;
  }

  public parseChoice(name: string, mode: "plural" | "selectordinal" | "select"): MessageNode {
    let offset = 0;
    this.skipSpaces();
    if (mode !== "select" && this.source.startsWith("offset:", this.pos)) {
      this.pos += "offset:".length;
      const raw = this.readWord(" ");
      offset = Number(raw);
      if (!Number.isInteger(offset) || offset < 0) {
        throw this.error(`plural offset must be a non-negative integer: ${raw}`);
      }
    }
    const options = new Map<string, MessageNode[]>();
    for (;;) {
      this.skipSpaces();
      if (this.peek() === "}") {
        this.pos += 1;
        break;
      }
      if (this.pos >= this.source.length) {
        throw this.error(`unclosed ${mode} argument ${name}`);
      }
      const selector = this.readWord("{ ");
      this.skipSpaces();
      if (this.peek() !== "{") {
        throw this.error(`option ${JSON.stringify(selector)} of ${name} must start with {`);
      }
      assertSelector(this, mode, selector);
      if (options.has(selector)) {
        throw this.error(`duplicate option ${selector} for ${name}`);
      }
      this.pos += 1;
      options.set(selector, this.parseMessage(true));
      this.pos += 1;
    }
    const other = options.get("other");
    if (other === undefined) {
      throw this.error(`${mode} argument ${name} must declare an other option`);
    }
    return { kind: "choice", mode, name, offset, options, other };
  }
}

function assertNumberStyle(parser: Parser, style: string | undefined): void {
  if (style === undefined || style === "integer" || style === "percent") {
    return;
  }
  const currency = /^(?:::)?currency\/(?<code>[A-Za-z]{3})$/u.exec(style);
  if (currency !== null) {
    return;
  }
  if (style === "::percent" || style === "::integer") {
    return;
  }
  throw parser.error(
    `number style must be integer, percent, or currency/XXX: ${JSON.stringify(style)}`,
  );
}

function assertSelector(parser: Parser, mode: string, selector: string): void {
  if (mode === "select") {
    if (!/^[A-Za-z0-9_-]+$/u.test(selector)) {
      throw parser.error(`invalid select option: ${JSON.stringify(selector)}`);
    }
    return;
  }
  if (/^=-?\d+(?:\.\d+)?$/u.test(selector)) {
    return;
  }
  if (!["zero", "one", "two", "few", "many", "other"].includes(selector)) {
    throw parser.error(`invalid plural option: ${JSON.stringify(selector)}`);
  }
}

export function parseIcuMessage(source: string): MessageNode[] {
  return new Parser(source).parseMessage(false);
}

export function messageValue(values: MessageValues, name: string): string | number | Date {
  const value = values[name];
  if (value === undefined) {
    throw new Error(
      `kamski i18n: missing value for argument ${JSON.stringify(name)}: pass it in the values object`,
    );
  }
  return value;
}

function numberValue(values: MessageValues, name: string): number {
  const value = messageValue(values, name);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`kamski i18n: argument ${JSON.stringify(name)} must be a finite number`);
  }
  return value;
}

function formatNumberNode(locale: string, value: number, style: string | undefined): string {
  if (style === "integer" || style === "::integer") {
    return numberFormatter(locale, { maximumFractionDigits: 0 }).format(value);
  }
  if (style === "percent" || style === "::percent") {
    return numberFormatter(locale, { style: "percent" }).format(value);
  }
  if (style !== undefined) {
    const currency = style.replace(/^::/u, "").slice("currency/".length).toUpperCase();
    return numberFormatter(locale, { currency, style: "currency" }).format(value);
  }
  return numberFormatter(locale).format(value);
}

export interface FormatContext {
  locale: string;
  values: MessageValues;
  pound?: number;
}

function dateStyleOf(style: string | undefined): "short" | "medium" | "long" | "full" {
  if (style === "short" || style === "long" || style === "full") {
    return style;
  }
  return "medium";
}

export function formatNodes(nodes: readonly MessageNode[], context: FormatContext): string {
  const { locale, pound, values } = context;
  let out = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
    } else if (node.kind === "pound") {
      out += pound === undefined ? "#" : numberFormatter(locale).format(pound);
    } else if (node.kind === "argument") {
      const value = messageValue(values, node.name);
      out += value instanceof Date ? value.toISOString() : String(value);
    } else if (node.kind === "number") {
      out += formatNumberNode(locale, numberValue(values, node.name), node.style);
    } else if (node.kind === "date") {
      const value = messageValue(values, node.name);
      if (!(value instanceof Date) && typeof value !== "number") {
        throw new TypeError(`kamski i18n: argument ${JSON.stringify(node.name)} must be a Date`);
      }
      const style = dateStyleOf(node.style);
      out += dateFormatter(locale, node.time ? { timeStyle: style } : { dateStyle: style }).format(
        value,
      );
    } else {
      out += formatChoice(node, context);
    }
  }
  return out;
}

function formatChoice(
  node: Extract<MessageNode, { kind: "choice" }>,
  context: FormatContext,
): string {
  const { locale, values } = context;
  if (node.mode === "select") {
    const key = String(messageValue(values, node.name));
    const chosen = node.options.get(key) ?? node.other;
    return formatNodes(chosen, context);
  }
  const value = numberValue(values, node.name);
  const exact = node.options.get(`=${value}`);
  if (exact !== undefined) {
    return formatNodes(exact, { ...context, pound: value - node.offset });
  }
  const adjusted = value - node.offset;
  const category = pluralRules(locale, {
    type: node.mode === "plural" ? "cardinal" : "ordinal",
  }).select(adjusted);
  const chosen = node.options.get(category) ?? node.other;
  return formatNodes(chosen, { ...context, pound: adjusted });
}

export function formatIcuMessage(
  locale: string,
  source: string,
  values: MessageValues = {},
): string {
  return formatNodes(parseIcuMessage(source), { locale, values });
}
