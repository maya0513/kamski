import type { Schema } from "@kamski-js/validation";
import { isRecord } from "../config-helpers.ts";
import type { PageSchemaInput } from "./page-declaration.ts";
import { parsePattern, type RouteParams } from "./route-pattern.ts";

type DeclaredField<Page, Key extends string> = Key extends keyof Page ? Page[Key] : undefined;

type ParamsInput<Page, Pattern extends string> = [keyof RouteParams<Pattern>] extends [
  keyof PageSchemaInput<DeclaredField<Page, "params">>,
]
  ? PageSchemaInput<DeclaredField<Page, "params">>
  : { [Key in keyof RouteParams<Pattern>]: never };

type SearchInput<Page> = PageSchemaInput<DeclaredField<Page, "searchParams">>;

type RequiredPart<Page, Pattern extends string> = ([keyof RouteParams<Pattern>] extends [never]
  ? Record<never, never>
  : { params: ParamsInput<Page, Pattern> }) &
  (Record<never, never> extends SearchInput<Page>
    ? Record<never, never>
    : { searchParams: SearchInput<Page> });

type OptionalPart<Page, Pattern extends string> = ([keyof RouteParams<Pattern>] extends [never]
  ? { params?: never }
  : Record<never, never>) &
  (Record<never, never> extends SearchInput<Page>
    ? { searchParams?: SearchInput<Page> | undefined }
    : Record<never, never>);

export type PageLinkInput<Page, Pattern extends string> = RequiredPart<Page, Pattern> &
  OptionalPart<Page, Pattern>;

function encodeSegment(text: string): string {
  const encoded = encodeURIComponent(text);
  return encoded === "." || encoded === ".." ? encoded.replaceAll(".", "%2E") : encoded;
}

function scalarText(value: unknown, where: string): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  throw new TypeError(`${where} must be a string, number, boolean, or bigint`);
}

function declaredKeys(schema: Schema<Record<string, unknown>> | undefined): Set<string> {
  const keys = new Set<string>();
  if (schema?.description?.kind === "object") {
    for (const key of Object.keys(schema.description.shape)) {
      keys.add(key);
    }
  }
  return keys;
}

function isSchema(value: unknown): value is Schema<Record<string, unknown>> {
  return isRecord(value) && typeof Reflect.get(value, "runAt") === "function";
}

function schemaOf(value: unknown): Schema<Record<string, unknown>> | undefined {
  return isSchema(value) ? value : undefined;
}

function validated(args: {
  field: "params" | "searchParams";
  pattern: string;
  schema: Schema<Record<string, unknown>> | undefined;
  value: Record<string, unknown>;
}): Record<string, unknown> {
  const { field, pattern, schema, value } = args;
  const declared = declaredKeys(schema);
  for (const key of Object.keys(value)) {
    if (!declared.has(key)) {
      throw new Error(
        `pageHref for ${pattern} names ${field}.${key}, which the page does not declare`,
      );
    }
  }
  if (schema === undefined) {
    return {};
  }
  const result = schema.runAt(value, [field]);
  if (!result.ok) {
    const [first] = result.issues;
    throw new Error(
      `pageHref for ${pattern} does not match the declared ${field}: ${first?.message ?? "invalid"}`,
    );
  }
  return result.value;
}

export function pageHref<Page, Pattern extends string>(
  page: Page,
  pattern: Pattern,
  ...input: Record<never, never> extends PageLinkInput<Page, Pattern>
    ? [input?: PageLinkInput<Page, Pattern>]
    : [input: PageLinkInput<Page, Pattern>]
): string {
  const declaration: Record<string, unknown> = isRecord(page) ? page : {};
  const given: Record<string, unknown> = isRecord(input[0]) ? input[0] : {};
  const rawParams: Record<string, unknown> = isRecord(given.params) ? given.params : {};
  const rawSearch: Record<string, unknown> = isRecord(given.searchParams) ? given.searchParams : {};
  const params = validated({
    field: "params",
    pattern,
    schema: schemaOf(declaration.params),
    value: rawParams,
  });
  validated({
    field: "searchParams",
    pattern,
    schema: schemaOf(declaration.searchParams),
    value: rawSearch,
  });
  const parts: string[] = [];
  for (const segment of parsePattern(pattern)) {
    if (segment.kind === "static") {
      parts.push(segment.value);
    } else if (segment.kind === "rest") {
      const value = params[segment.name];
      if (!Array.isArray(value)) {
        throw new TypeError(`pageHref for ${pattern} is missing params.${segment.name}`);
      }
      for (const part of value) {
        const text = scalarText(part, `params.${segment.name}`);
        if (text === "") {
          throw new TypeError(`params.${segment.name} must not contain an empty segment string`);
        }
        parts.push(encodeSegment(text));
      }
    } else {
      const value = params[segment.name];
      if (value === undefined) {
        throw new Error(`pageHref for ${pattern} is missing params.${segment.name}`);
      }
      const text = scalarText(value, `params.${segment.name}`);
      if (text === "") {
        throw new TypeError(`params.${segment.name} must not be an empty segment string`);
      }
      parts.push(encodeSegment(text));
    }
  }
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(rawSearch)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        query.append(name, scalarText(item, `searchParams.${name}`));
      }
    } else if (value !== undefined) {
      query.append(name, scalarText(value, `searchParams.${name}`));
    }
  }
  const text = query.toString();
  return `/${parts.join("/")}${text === "" ? "" : `?${text}`}`;
}
