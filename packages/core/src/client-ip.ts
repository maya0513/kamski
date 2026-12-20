import { requestRegistry } from "./request-registry.ts";

const clientIps = requestRegistry<string>("kamski.clientIp");

function parseIpv4(candidate: string): number[] | undefined {
  const octets = candidate.split(".");
  if (
    octets.length !== 4 ||
    octets.some((octet) => !/^[0-9]{1,3}$/u.test(octet) || Number(octet) > 255)
  ) {
    return undefined;
  }
  return octets.map(Number);
}

function formatIpv4(octets: readonly number[]): string {
  return octets.join(".");
}

function parseIpv6Side(side: string, allowIpv4: boolean): number[] | undefined {
  if (side === "") {
    return [];
  }
  const parts = side.split(":"),
    groups: number[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.includes(".")) {
      if (!allowIpv4 || index !== parts.length - 1) {
        return undefined;
      }
      const octets = parseIpv4(part);
      if (octets === undefined) {
        return undefined;
      }
      groups.push(
        (octets[0] as number) * 256 + (octets[1] as number),
        (octets[2] as number) * 256 + (octets[3] as number),
      );
    } else {
      if (!/^[0-9a-f]{1,4}$/u.test(part)) {
        return undefined;
      }
      groups.push(Number.parseInt(part, 16));
    }
  }
  return groups;
}

function parseIpv6(candidate: string): number[] | undefined {
  const halves = candidate.split("::");
  if (halves.length > 2) {
    return undefined;
  }
  const head = parseIpv6Side(halves[0] as string, halves.length === 1);
  if (head === undefined) {
    return undefined;
  }
  if (halves.length === 1) {
    return head.length === 8 ? head : undefined;
  }
  const tail = parseIpv6Side(halves[1] as string, true);
  if (tail === undefined || head.length + tail.length > 7) {
    return undefined;
  }
  return [...head, ...Array.from({ length: 8 - head.length - tail.length }, () => 0), ...tail];
}

function formatIpv6(groups: readonly number[]): string {
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 65_535) {
    const high = groups[6] as number,
      low = groups[7] as number;
    return formatIpv4([Math.floor(high / 256), high % 256, Math.floor(low / 256), low % 256]);
  }
  let bestStart = -1,
    bestLength = 0,
    runStart = -1,
    runLength = 0;
  for (const [index, group] of groups.entries()) {
    if (group === 0) {
      if (runStart === -1) {
        runStart = index;
        runLength = 1;
      } else {
        runLength += 1;
      }
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
    } else {
      runStart = -1;
      runLength = 0;
    }
  }
  const hex = groups.map((group) => group.toString(16));
  if (bestLength < 2) {
    return hex.join(":");
  }
  return `${hex.slice(0, bestStart).join(":")}::${hex.slice(bestStart + bestLength).join(":")}`;
}

export function normalizeClientIp(value: string): string | undefined {
  let candidate = value.trim().toLowerCase();
  const bracketed = candidate.startsWith("[") && candidate.endsWith("]");
  if (bracketed) {
    candidate = candidate.slice(1, -1);
  }
  const zoneIndex = candidate.indexOf("%");
  if (zoneIndex !== -1) {
    candidate = candidate.slice(0, zoneIndex);
  }
  if (candidate.includes(":")) {
    const groups = parseIpv6(candidate);
    return groups === undefined ? undefined : formatIpv6(groups);
  }
  if (bracketed) {
    return undefined;
  }
  const octets = parseIpv4(candidate);
  return octets === undefined ? undefined : formatIpv4(octets);
}

export function clientIpFromHeaderValue(value: string | null): string | undefined {
  if (value === null) {
    return undefined;
  }
  const comma = value.indexOf(",");
  return normalizeClientIp(comma === -1 ? value : value.slice(0, comma));
}

export function setClientIp(request: Request, ip: string): void {
  const normalized = normalizeClientIp(ip);
  if (normalized === undefined) {
    throw new Error("client ip must be an IPv4 or IPv6 address");
  }
  clientIps.set(request, normalized);
}

export function requestClientIp(request: Request): string | undefined {
  return clientIps.get(request);
}

export function clientIpRateLimitKey(ip: string): string {
  const groups = ip.includes(":") ? parseIpv6(ip) : undefined;
  if (groups === undefined) {
    return ip;
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}
