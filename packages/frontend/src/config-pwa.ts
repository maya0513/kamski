import { assertConfigKnownKeys, assertConfigRecord } from "./config-helpers.ts";

export interface PwaIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

export interface PwaConfig {
  name: string;
  shortName?: string;
  description?: string;
  themeColor: string;
  backgroundColor: string;
  display?: "standalone" | "fullscreen" | "minimal-ui" | "browser";
  startUrl?: string;
  offline?: string;
  precache?: "shell" | "all";
  icons: PwaIcon[];
}

const COLOR = /^#[0-9a-fA-F]{6}$/u;
const DISPLAYS = new Set(["standalone", "fullscreen", "minimal-ui", "browser"]);

function nonEmpty(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: pwa.${label} must be a non-empty string`);
  }
  if (value.trim() === "") {
    throw new Error(`kamski config: pwa.${label} must be a non-empty string`);
  }
  return value;
}

function color(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: pwa.${label} must be a hex color such as "#ffffff"`);
  }
  if (!COLOR.test(value)) {
    throw new Error(`kamski config: pwa.${label} must be a hex color such as "#ffffff"`);
  }
  return value;
}

function rootPath(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(
      `kamski config: pwa.${label} must be a root-relative path such as "/offline"`,
    );
  }
  if (!value.startsWith("/") || value.startsWith("//")) {
    throw new Error(`kamski config: pwa.${label} must be a root-relative path such as "/offline"`);
  }
  return value;
}

function assertPwaChoices(record: Record<string, unknown>): void {
  if (record.precache !== undefined && typeof record.precache !== "string") {
    throw new TypeError('kamski config: pwa.precache must be "shell" or "all"');
  }
  if (record.precache !== undefined && record.precache !== "shell" && record.precache !== "all") {
    throw new Error('kamski config: pwa.precache must be "shell" or "all"');
  }
  if (record.display !== undefined && typeof record.display !== "string") {
    throw new TypeError(
      'kamski config: pwa.display must be "standalone", "fullscreen", "minimal-ui", or "browser"',
    );
  }
  if (typeof record.display === "string" && !DISPLAYS.has(record.display)) {
    throw new Error(
      'kamski config: pwa.display must be "standalone", "fullscreen", "minimal-ui", or "browser"',
    );
  }
}

export function validatePwa(value: unknown): PwaConfig {
  assertConfigRecord("pwa", value);
  const record = value;
  assertConfigKnownKeys(
    "pwa.",
    record,
    new Set([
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
    ]),
  );
  if (!Array.isArray(record.icons)) {
    throw new TypeError(
      'kamski config: pwa.icons must declare at least one icon such as { src: "/icon.svg", sizes: "any", type: "image/svg+xml" }',
    );
  }
  if (record.icons.length === 0) {
    throw new Error(
      'kamski config: pwa.icons must declare at least one icon such as { src: "/icon.svg", sizes: "any", type: "image/svg+xml" }',
    );
  }
  const icons = record.icons.map((icon: unknown, index: number) => {
    assertConfigRecord(`pwa.icons[${index}]`, icon);
    const iconRecord = icon;
    assertConfigKnownKeys(
      `pwa.icons[${index}].`,
      iconRecord,
      new Set(["src", "sizes", "type", "purpose"]),
    );
    return {
      sizes: nonEmpty(`icons[${index}].sizes`, iconRecord.sizes),
      src: rootPath(`icons[${index}].src`, iconRecord.src),
      type: nonEmpty(`icons[${index}].type`, iconRecord.type),
      ...(iconRecord.purpose === undefined
        ? {}
        : { purpose: nonEmpty(`icons[${index}].purpose`, iconRecord.purpose) }),
    };
  });
  assertPwaChoices(record);
  return {
    backgroundColor: color("backgroundColor", record.backgroundColor),
    icons,
    name: nonEmpty("name", record.name),
    themeColor: color("themeColor", record.themeColor),
    ...(record.description === undefined
      ? {}
      : { description: nonEmpty("description", record.description) }),
    ...(record.display === "standalone" ||
    record.display === "fullscreen" ||
    record.display === "minimal-ui" ||
    record.display === "browser"
      ? { display: record.display }
      : {}),
    ...(record.offline === undefined ? {} : { offline: rootPath("offline", record.offline) }),
    ...(record.precache === "shell" || record.precache === "all"
      ? { precache: record.precache }
      : {}),
    ...(record.shortName === undefined
      ? {}
      : { shortName: nonEmpty("shortName", record.shortName) }),
    ...(record.startUrl === undefined ? {} : { startUrl: rootPath("startUrl", record.startUrl) }),
  };
}
