import type {
  IcuChoice,
  IcuChoices,
  IcuNode,
  IcuNumberStyle,
  MessageValue,
  MessageValues,
} from "./icu.ts";
import { parseIcuMessage } from "./icu-parse.ts";

export function renderMessageValue(value: MessageValue): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  return String(value);
}

function argumentValue(name: string, values: MessageValues): MessageValue {
  const value = Object.hasOwn(values, name) ? values[name] : undefined;
  if (value === undefined) {
    throw new Error(`kamski i18n: missing value for argument ${JSON.stringify(name)}`);
  }
  return value;
}

function numberValue(name: string, values: MessageValues): number {
  const value = argumentValue(name, values);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`kamski i18n: argument ${JSON.stringify(name)} must be a finite number`);
  }
  return value;
}

function dateValue(name: string, values: MessageValues): Date {
  const value = argumentValue(name, values);
  let date: Date | null = null;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "number") {
    date = new Date(value);
  }
  if (date === null || Number.isNaN(date.getTime())) {
    throw new Error(
      `kamski i18n: argument ${JSON.stringify(name)} must be a Date or epoch milliseconds`,
    );
  }
  return date;
}

function formatNumberNode(locale: string, style: IcuNumberStyle, value: number): string {
  if (style.kind === "integer") {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
  }
  if (style.kind === "percent") {
    return new Intl.NumberFormat(locale, { style: "percent" }).format(value);
  }
  if (style.kind === "currency") {
    return new Intl.NumberFormat(locale, { currency: style.currency, style: "currency" }).format(
      value,
    );
  }
  return new Intl.NumberFormat(locale).format(value);
}

function choiceFor(options: IcuChoices, selector: string): IcuChoice {
  return options.all.find((option) => option.selector === selector) ?? options.other;
}

interface FormatContext {
  readonly locale: string;
  readonly values: MessageValues;
  readonly pound: number;
}

function formatChoice(
  context: FormatContext,
  node: Extract<IcuNode, { kind: "plural" | "selectordinal" | "select" }>,
): string {
  const { locale, values } = context;
  if (node.kind === "select") {
    const selected = renderMessageValue(argumentValue(node.name, values));
    return formatNodes(context, choiceFor(node.options, selected).message);
  }
  const value = numberValue(node.name, values);
  const exact = node.options.all.find(
    (option) => option.selector.startsWith("=") && Number(option.selector.slice(1)) === value,
  );
  const adjusted = value - node.offset;
  const category = new Intl.PluralRules(locale, {
    type: node.kind === "plural" ? "cardinal" : "ordinal",
  }).select(adjusted);
  const choice = exact ?? choiceFor(node.options, category);
  return formatNodes({ locale, pound: adjusted, values }, choice.message);
}

function formatNodes(context: FormatContext, nodes: readonly IcuNode[]): string {
  const { locale, pound, values } = context;
  let result = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      result += node.value;
    } else if (node.kind === "pound") {
      result += new Intl.NumberFormat(locale).format(pound);
    } else if (node.kind === "argument") {
      result += renderMessageValue(argumentValue(node.name, values));
    } else if (node.kind === "number") {
      result += formatNumberNode(locale, node.style, numberValue(node.name, values));
    } else if (node.kind === "date" || node.kind === "time") {
      const options = node.kind === "date" ? { dateStyle: node.style } : { timeStyle: node.style };
      result += new Intl.DateTimeFormat(locale, options).format(dateValue(node.name, values));
    } else {
      result += formatChoice(context, node);
    }
  }
  return result;
}

export function formatIcuMessage(
  locale: string,
  source: string,
  values: MessageValues = {},
): string {
  return formatNodes({ locale, pound: 0, values }, parseIcuMessage(source));
}

export function icuPlaceholderNames(nodes: readonly IcuNode[]): Set<string> {
  const names = new Set<string>();
  for (const node of nodes) {
    if (node.kind !== "text" && node.kind !== "pound") {
      names.add(node.name);
      if (node.kind === "plural" || node.kind === "selectordinal" || node.kind === "select") {
        addChoicePlaceholderNames(names, node.options);
      }
    }
  }
  return names;
}

function addChoicePlaceholderNames(names: Set<string>, options: IcuChoices): void {
  for (const option of options.all) {
    for (const name of icuPlaceholderNames(option.message)) {
      names.add(name);
    }
  }
}
