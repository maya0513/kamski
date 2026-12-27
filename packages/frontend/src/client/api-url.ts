import type { ApiRequestInput, ApiRouteData } from "./api-types.ts";

export function scalarText(
  value: unknown,
  where: string,
  kinds = "string, number, boolean, or bigint",
): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  throw new TypeError(`${where} must be a ${kinds}`);
}

function paramValue(input: ApiRequestInput, name: string, path: string): unknown {
  const value = input.params?.[name];
  if (value === undefined) {
    throw new Error(`missing param "${name}" for ${path}`);
  }
  return value;
}

function encodeParamPart(part: string): string {
  return part === "." || part === ".." ? part.replaceAll(".", "%2E") : encodeURIComponent(part);
}

type RouteSegment =
  | { kind: "static"; text: string }
  | { kind: "param"; name: string }
  | { kind: "catchAll"; name: string };

export function parseRouteSegments(path: string): RouteSegment[] {
  return path.split("/").map((segment): RouteSegment => {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      return { kind: "catchAll", name: segment.slice(4, -1) };
    }
    if (segment.startsWith("[") && segment.endsWith("]")) {
      return { kind: "param", name: segment.slice(1, -1) };
    }
    return { kind: "static", text: segment };
  });
}

export interface PreparedRoute {
  route: ApiRouteData;
  segments: RouteSegment[];
}

export function buildUrl(prepared: PreparedRoute, input: ApiRequestInput): string {
  const segments: string[] = [];
  for (const segment of prepared.segments) {
    if (segment.kind === "catchAll") {
      const value = paramValue(input, segment.name, prepared.route.path);
      if (!Array.isArray(value)) {
        throw new TypeError(`param "${segment.name}" must be an array of segment strings`);
      }
      if (value.length > 0) {
        segments.push(
          value
            .map((part) => {
              const text = scalarText(part, `param "${segment.name}"`);
              if (text === "") {
                throw new TypeError(
                  `param "${segment.name}" must not contain an empty segment string`,
                );
              }
              return encodeParamPart(text);
            })
            .join("/"),
        );
      }
    } else if (segment.kind === "param") {
      const text = scalarText(
        paramValue(input, segment.name, prepared.route.path),
        `param "${segment.name}"`,
      );
      segments.push(encodeParamPart(text));
    } else {
      segments.push(segment.text);
    }
  }
  const joined = segments.join("/");
  if (input.query === undefined) {
    return joined;
  }
  const pairs: [string, string][] = [];
  for (const [name, value] of Object.entries(input.query)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined) {
          pairs.push([name, scalarText(item, `query "${name}"`)]);
        }
      }
    } else if (value !== undefined) {
      pairs.push([name, scalarText(value, `query "${name}"`)]);
    }
  }
  return pairs.length === 0 ? joined : `${joined}?${new URLSearchParams(pairs).toString()}`;
}
