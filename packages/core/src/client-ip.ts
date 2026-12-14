const registryKey = Symbol.for("kamski.clientIp");

type ClientIpHost = Record<symbol, WeakMap<Request, string> | undefined>;

function clientIpRegistry(host: ClientIpHost): WeakMap<Request, string> {
  let registry = host[registryKey];
  if (registry === undefined) {
    registry = new WeakMap<Request, string>();
    host[registryKey] = registry;
  }
  return registry;
}

const clientIps = clientIpRegistry(globalThis);

const IP_SHAPE = /^[0-9a-fA-F:.]+$/u;
const IPV4_MAPPED = /^::ffff:(?<ipv4>\d{1,3}(?:\.\d{1,3}){3})$/u;

export function normalizeClientIp(value: string): string | undefined {
  let candidate = value.trim().toLowerCase();
  if (candidate.startsWith("[") && candidate.endsWith("]")) {
    candidate = candidate.slice(1, -1);
  }
  const zoneIndex = candidate.indexOf("%");
  if (zoneIndex !== -1) {
    candidate = candidate.slice(0, zoneIndex);
  }
  if (!IP_SHAPE.test(candidate) || (!candidate.includes(".") && !candidate.includes(":"))) {
    return undefined;
  }
  if (candidate.includes(".") && !candidate.includes(":")) {
    const octets = candidate.split(".");
    if (octets.length !== 4 || octets.some((octet) => octet === "" || Number(octet) > 255)) {
      return undefined;
    }
    return octets.map((octet) => String(Number(octet))).join(".");
  }
  const mapped = IPV4_MAPPED.exec(candidate);
  if (mapped !== null) {
    return normalizeClientIp(candidate.slice("::ffff:".length));
  }
  return candidate;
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
    throw new TypeError(`client ip is invalid: ${JSON.stringify(ip)}`);
  }
  clientIps.set(request, normalized);
}

export function requestClientIp(request: Request): string | undefined {
  return clientIps.get(request);
}
