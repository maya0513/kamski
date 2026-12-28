import { isRecord } from "../config-helpers.ts";

export type RouteSegment =
  | { kind: "literal"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

const PARAM = /^\[(?<name>[A-Za-z_][A-Za-z0-9_]*)\]$/u;
const REST = /^\[\.\.\.(?<name>[A-Za-z_][A-Za-z0-9_]*)\]$/u;

export function parseRouteSegments(path: string): RouteSegment[] {
  return path
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => {
      const rest = REST.exec(segment);
      if (rest?.groups?.name !== undefined) {
        return { kind: "rest", name: rest.groups.name };
      }
      const param = PARAM.exec(segment);
      if (param?.groups?.name !== undefined) {
        return { kind: "param", name: param.groups.name };
      }
      return { kind: "literal", value: segment };
    });
}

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

export interface ApiCallInputData {
  body?: unknown;
  headers?: Record<string, string | number | undefined> | undefined;
  idempotencyKey?: unknown;
  params?: Record<string, unknown> | undefined;
  query?: Record<string, unknown> | undefined;
}

export interface PreparedRoute {
  route: { path: string };
  segments: RouteSegment[];
}

function segmentValues(
  segment: RouteSegment,
  params: Record<string, unknown> | undefined,
  path: string,
): string[] {
  if (segment.kind === "literal") {
    return [segment.value];
  }
  const value = params?.[segment.name];
  if (value === undefined) {
    throw new Error(`missing param "${segment.name}" for ${path}`);
  }
  if (segment.kind === "rest") {
    if (!Array.isArray(value)) {
      throw new TypeError(`param "${segment.name}" must be an array of segment strings`);
    }
    return value.map((part: unknown) => {
      if (part === "") {
        throw new TypeError(`param "${segment.name}" must not contain an empty segment string`);
      }
      return encodeSegment(scalarText(part, `param "${segment.name}"`));
    });
  }
  return [encodeSegment(scalarText(value, `param "${segment.name}"`))];
}

function appendQueryValue(params: URLSearchParams, name: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== undefined) {
        params.append(name, scalarText(item, `query "${name}"`));
      }
    }
  } else if (value !== undefined) {
    params.append(name, scalarText(value, `query "${name}"`));
  }
}

function queryString(query: Record<string, unknown> | undefined): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    appendQueryValue(params, name, value);
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

function isPreparedRoute(value: unknown): value is PreparedRoute {
  return (
    typeof value === "object" &&
    value !== null &&
    "route" in value &&
    "segments" in value &&
    Array.isArray(value.segments)
  );
}

export function buildUrl(
  baseUrl: string | undefined,
  path: string,
  input?: ApiCallInputData,
): string;
export function buildUrl(prepared: PreparedRoute, input?: ApiCallInputData): string;
export function buildUrl(...args: unknown[]): string {
  const [first, second, third] = args,
    prepared = isPreparedRoute(first) ? first : undefined,
    routePath = prepared === undefined ? String(second) : prepared.route.path,
    rawData = prepared === undefined ? third : second,
    data: ApiCallInputData | undefined = isRecord(rawData) ? rawData : undefined,
    base = typeof first === "string" ? first : undefined,
    segments = (prepared?.segments ?? parseRouteSegments(routePath)).flatMap((segment) =>
      segmentValues(segment, data?.params, routePath),
    );
  return `${base === undefined ? "" : base.replace(/\/+$/u, "")}/${segments.join("/")}${queryString(data?.query)}`;
}
