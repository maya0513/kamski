import { assertKnownKeys, isRecord, nonEmptyString } from "./config-helpers.ts";

export interface PwaIcon {
  purpose?: string | undefined;
  sizes: string;
  src: string;
  type: string;
}

export interface PwaConfig {
  backgroundColor: string;
  description?: string | undefined;
  display?: "browser" | "fullscreen" | "minimal-ui" | "standalone" | undefined;
  icons: PwaIcon[];
  name: string;
  offline?: string | undefined;
  precache?: "all" | "shell" | undefined;
  shortName?: string | undefined;
  startUrl?: string | undefined;
  themeColor: string;
}

const KNOWN_KEYS = [
  "name",
  "shortName",
  "description",
  "themeColor",
  "backgroundColor",
  "display",
  "startUrl",
  "offline",
  "precache",
  "icons",
];
const DISPLAYS: readonly NonNullable<PwaConfig["display"]>[] = [
  "standalone",
  "fullscreen",
  "minimal-ui",
  "browser",
];
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;

function hexColor(name: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a hex color such as "#111111": ${String(value)}`);
  }
  if (!HEX_COLOR.test(value)) {
    throw new Error(`${name} must be a hex color such as "#111111": ${value}`);
  }
  return value;
}

function rootRelativePath(name: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(
      `${name} must be a root-relative path such as "/offline": ${String(value)}`,
    );
  }
  if (!value.startsWith("/") || value.startsWith("//") || /[\s\\]/u.test(value)) {
    throw new Error(`${name} must be a root-relative path such as "/offline": ${value}`);
  }
  return value;
}

function validateIcon(value: unknown, index: number): PwaIcon {
  const where = `pwa.icons[${index}]`;
  if (!isRecord(value)) {
    throw new TypeError(`${where} must be an object`);
  }
  assertKnownKeys(value, ["src", "sizes", "type", "purpose"], where);
  const icon: PwaIcon = {
    sizes: nonEmptyString(`${where}.sizes`, value.sizes),
    src: rootRelativePath(`${where}.src`, value.src),
    type: nonEmptyString(`${where}.type`, value.type),
  };
  if (value.purpose !== undefined) {
    icon.purpose = nonEmptyString(`${where}.purpose`, value.purpose);
  }
  return icon;
}

export function validatePwaConfig(value: unknown): PwaConfig {
  if (!isRecord(value)) {
    throw new TypeError("pwa must be an object");
  }
  assertKnownKeys(value, KNOWN_KEYS, "pwa");
  if (!Array.isArray(value.icons)) {
    throw new TypeError("pwa.icons must be an array");
  }
  if (value.icons.length === 0) {
    throw new Error("pwa.icons must declare at least one icon");
  }
  const pwa: PwaConfig = {
    backgroundColor: hexColor("pwa.backgroundColor", value.backgroundColor),
    icons: value.icons.map((icon, index) => validateIcon(icon, index)),
    name: nonEmptyString("pwa.name", value.name),
    themeColor: hexColor("pwa.themeColor", value.themeColor),
  };
  if (value.shortName !== undefined) {
    pwa.shortName = nonEmptyString("pwa.shortName", value.shortName);
  }
  if (value.description !== undefined) {
    pwa.description = nonEmptyString("pwa.description", value.description);
  }
  if (value.display !== undefined) {
    if (typeof value.display !== "string") {
      throw new TypeError(`pwa.display must be one of ${DISPLAYS.join(", ")}`);
    }
    const display = DISPLAYS.find((candidate) => candidate === value.display);
    if (display === undefined) {
      throw new Error(`pwa.display must be one of ${DISPLAYS.join(", ")}: ${value.display}`);
    }
    pwa.display = display;
  }
  if (value.startUrl !== undefined) {
    pwa.startUrl = rootRelativePath("pwa.startUrl", value.startUrl);
  }
  if (value.offline !== undefined) {
    pwa.offline = rootRelativePath("pwa.offline", value.offline);
  }
  if (value.precache !== undefined) {
    if (typeof value.precache !== "string") {
      throw new TypeError('pwa.precache must be "shell" or "all"');
    }
    if (value.precache !== "shell" && value.precache !== "all") {
      throw new Error(`pwa.precache must be "shell" or "all": ${value.precache}`);
    }
    pwa.precache = value.precache;
  }
  return pwa;
}
