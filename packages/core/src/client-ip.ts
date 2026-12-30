import { requestRegistry } from "./request-registry.ts";
function parseIpv4(value: string): number[] | undefined {
  const parts = value.split(".");
  if (parts.length !== 4) {
    return undefined;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) {
      return undefined;
    }
    const octet = Number(part);
    if (octet > 255) {
      return undefined;
    }
    octets.push(octet);
  }
  return octets;
}

function parseSide(side: string): number[] | undefined {
  if (side === "") {
    return [];
  }
  const groups: number[] = [];
  for (const part of side.split(":")) {
    if (!/^[0-9A-Fa-f]{1,4}$/u.test(part)) {
      return undefined;
    }
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function parseIpv6(value: string): number[] | undefined {
  let text = value;
  const zone = text.indexOf("%");
  if (zone !== -1) {
    text = text.slice(0, zone + Number(zone === text.length - 1));
  }
  let embedded: number[] | null = null;
  if (text.includes(".")) {
    const colon = text.lastIndexOf(":");
    const octets = parseIpv4(text.slice(colon + 1));
    if (octets === undefined) {
      return undefined;
    }
    embedded = [
      (octets[0] as number) * 256 + (octets[1] as number),
      (octets[2] as number) * 256 + (octets[3] as number),
    ];
    text = text.slice(0, colon + 1);
    text = text.slice(0, text.length - Number(!text.endsWith("::")));
  }
  const halves = text.split("::");
  if (halves.length > 2) {
    return undefined;
  }
  const head = parseSide(halves[0] as string);
  if (head === undefined) {
    return undefined;
  }
  const tailGroups = embedded ?? [];
  if (halves.length === 1) {
    const groups = [...head, ...tailGroups];
    return groups.length === 8 ? groups : undefined;
  }
  const tail = parseSide(halves[1] as string);
  if (tail === undefined) {
    return undefined;
  }
  const present = head.length + tail.length + tailGroups.length;
  if (present >= 8) {
    return undefined;
  }
  return [...head, ...Array.from({ length: 8 - present }, () => 0), ...tail, ...tailGroups];
}

function formatIpv6(groups: readonly number[]): string {
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let index = 0; index <= groups.length; index += 1) {
    if (index < groups.length && groups[index] === 0) {
      if (runStart === -1) {
        runStart = index;
        runLength = 1;
      } else {
        runLength += 1;
      }
    } else {
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
      runStart = -1;
      runLength = 0;
    }
  }
  const hex = groups.map((group) => group.toString(16));
  if (bestLength < 2) {
    return hex.join(":");
  }
  const before = hex.slice(0, bestStart).join(":");
  const after = hex.slice(bestStart + bestLength).join(":");
  return `${before}::${after}`;
}

export function normalizeClientIp(value: string): string | undefined {
  let text = value.trim();
  if (text.startsWith("[") || text.endsWith("]")) {
    if (!(text.startsWith("[") && text.endsWith("]") && text.includes(":"))) {
      return undefined;
    }
    text = text.slice(1, -1);
  }
  if (!text.includes(":")) {
    const octets = parseIpv4(text);
    return octets === undefined ? undefined : octets.join(".");
  }
  const groups = parseIpv6(text);
  if (groups === undefined) {
    return undefined;
  }
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 65_535;
  if (mapped) {
    const high = groups[6] as number;
    const low = groups[7] as number;
    return `${Math.floor(high / 256)}.${high % 256}.${Math.floor(low / 256)}.${low % 256}`;
  }
  return formatIpv6(groups);
}

export function clientIpFromHeaderValue(value: string | null): string | undefined {
  if (value === null) {
    return undefined;
  }
  return normalizeClientIp(value.split(",")[0] as string);
}

export function clientIpRateLimitKey(ip: string): string {
  const normalized = normalizeClientIp(ip) as string;
  if (!normalized.includes(":")) {
    return normalized;
  }
  const groups = parseIpv6(normalized) as number[];
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

const REGISTRY_KEY = Symbol.for("kamski.clientIp");

function registry(): WeakMap<Request, string> {
  return requestRegistry<string>(REGISTRY_KEY);
}

registry();

export function setClientIp(request: Request, ip: string): void {
  const normalized = normalizeClientIp(ip);
  if (normalized === undefined) {
    throw new Error("client ip must be an IPv4 or IPv6 address");
  }
  registry().set(request, normalized);
}

export function requestClientIp(request: Request): string | undefined {
  return registry().get(request);
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

export function assertTrustedClientIpHeader(name: string | undefined): void {
  if (name !== undefined && !HEADER_NAME.test(name)) {
    throw new Error("trustedClientIpHeader is not a valid header name");
  }
}

export function nodeClientIpOf(
  request: { headers: Record<string, string | string[] | undefined> },
  trustedClientIpHeader: string | undefined,
): string | undefined {
  if (trustedClientIpHeader !== undefined) {
    const declared = request.headers[trustedClientIpHeader.toLowerCase()];
    const first = Array.isArray(declared) ? declared[0] : declared;
    if (first !== undefined) {
      const comma = first.indexOf(",");
      const candidate = (comma === -1 ? first : first.slice(0, comma)).trim();
      const normalized = normalizeClientIp(candidate);
      if (normalized !== undefined) {
        return normalized;
      }
    }
  }
  const socket: unknown = Reflect.get(request, "socket");
  const remote: unknown =
    typeof socket === "object" && socket !== null
      ? Reflect.get(socket, "remoteAddress")
      : undefined;
  return typeof remote === "string" ? normalizeClientIp(remote) : undefined;
}
