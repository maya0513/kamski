import { isRecord } from "../config-helpers.ts";

export type HydrateTrigger =
  | "idle"
  | "load"
  | "none"
  | "only"
  | "visible"
  | { idle: { timeoutMs: number } }
  | { media: string };

const STRING_TRIGGERS: readonly HydrateTrigger[] = ["load", "idle", "visible", "only", "none"];

export function parseTrigger(value: string): HydrateTrigger {
  const known = STRING_TRIGGERS.find((trigger) => trigger === value);
  if (known !== undefined) {
    return known;
  }
  if (value.startsWith("media:") && value.length > "media:".length) {
    return { media: value.slice("media:".length) };
  }
  const idle = /^idle:(?<timeout>\d+)$/u.exec(value);
  if (idle?.groups?.timeout !== undefined) {
    const timeoutMs = Number(idle.groups.timeout);
    if (Number.isSafeInteger(timeoutMs) && timeoutMs > 0) {
      return { idle: { timeoutMs } };
    }
  }
  throw new Error(
    `unknown hydrate trigger "${value}": known triggers are load, idle, visible, only, none, media:<query>, and idle:<timeoutMs>`,
  );
}

export function triggerToString(trigger: HydrateTrigger): string {
  if (typeof trigger === "string") {
    return trigger;
  }
  if ("media" in trigger) {
    return `media:${trigger.media}`;
  }
  return `idle:${trigger.idle.timeoutMs}`;
}

export function validateTrigger(value: unknown, where: string): HydrateTrigger {
  if (typeof value === "string") {
    try {
      return parseTrigger(value);
    } catch {
      throw new Error(
        `${where}: unknown hydrate trigger "${value}": known triggers are load, idle, visible, only, none, media:<query>, and idle:<timeoutMs>`,
      );
    }
  }
  if (!isRecord(value)) {
    throw new TypeError(
      `${where} trigger must be "load", "idle", "visible", "only", "none", { media: "<query>" }, or { idle: { timeoutMs } }`,
    );
  }
  const keys = Object.keys(value);
  for (const key of keys) {
    if (key !== "media" && key !== "idle") {
      throw new Error(`${where}: unknown trigger key "${key}"`);
    }
  }
  if (keys.length !== 1) {
    throw new TypeError(
      `${where} trigger must be "load", "idle", "visible", "only", "none", { media: "<query>" }, or { idle: { timeoutMs } }`,
    );
  }
  if (Object.hasOwn(value, "media")) {
    if (typeof value.media !== "string") {
      throw new TypeError(`${where} trigger must declare media as a string query`);
    }
    if (value.media.trim() === "") {
      throw new Error(`${where} trigger must declare a non-empty media query`);
    }
    return { media: value.media };
  }
  const { idle } = value;
  if (!isRecord(idle)) {
    throw new TypeError(`${where}: an idle trigger must declare { idle: { timeoutMs } }`);
  }
  for (const key of Object.keys(idle)) {
    if (key !== "timeoutMs") {
      throw new Error(`${where}: unknown idle trigger key "${key}"`);
    }
  }
  if (typeof idle.timeoutMs !== "number") {
    throw new TypeError(`${where} idle trigger must declare timeoutMs as a number`);
  }
  if (!Number.isInteger(idle.timeoutMs) || idle.timeoutMs < 1) {
    throw new Error(`${where} idle trigger timeoutMs must be a positive integer`);
  }
  return { idle: { timeoutMs: idle.timeoutMs } };
}
