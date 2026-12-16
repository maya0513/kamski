export type HydrateTrigger =
  | "load"
  | "idle"
  | "visible"
  | "only"
  | "none"
  | { media: string }
  | { idle: { timeoutMs: number } };

const TRIGGER_NAMES = ["load", "idle", "visible", "only", "none"] as const;

export const DEFAULT_IDLE_TIMEOUT_MS = 2000;

function knownTriggers(): string {
  return 'load, idle, visible, only, none, { media: "<query>" }, and { idle: { timeoutMs } }';
}

export function assertTrigger(trigger: unknown, label: string): HydrateTrigger {
  if (typeof trigger === "string") {
    const name = TRIGGER_NAMES.find((candidate) => candidate === trigger);
    if (name !== undefined) {
      return name;
    }
    throw new Error(
      `${label}: unknown hydrate trigger ${JSON.stringify(trigger)}: known triggers are ${knownTriggers()}`,
    );
  }
  if (typeof trigger === "object" && trigger !== null && !Array.isArray(trigger)) {
    const keys = Object.keys(trigger);
    if (keys.includes("media")) {
      const unknown = keys.find((key) => key !== "media");
      if (unknown !== undefined) {
        throw new Error(
          `${label}: unknown trigger key "${unknown}": a media trigger declares only media`,
        );
      }
      const media: unknown = Reflect.get(trigger, "media");
      if (typeof media !== "string") {
        throw new TypeError(`${label}: a media trigger must declare media as a string query`);
      }
      if (media.trim() === "") {
        throw new Error(`${label}: a media trigger must declare a non-empty media query`);
      }
      return { media };
    }
    if (keys.includes("idle")) {
      const unknown = keys.find((key) => key !== "idle");
      if (unknown !== undefined) {
        throw new Error(
          `${label}: unknown trigger key "${unknown}": an idle trigger declares only idle`,
        );
      }
      const idle: unknown = Reflect.get(trigger, "idle");
      if (typeof idle !== "object" || idle === null || Array.isArray(idle)) {
        throw new TypeError(
          `${label}: an idle trigger must declare { idle: { timeoutMs } } with the longest wait in milliseconds`,
        );
      }
      const idleKeys = Object.keys(idle);
      const unknownIdle = idleKeys.find((key) => key !== "timeoutMs");
      if (unknownIdle !== undefined) {
        throw new Error(
          `${label}: unknown idle trigger key "${unknownIdle}": an idle trigger declares only timeoutMs`,
        );
      }
      const timeoutMs: unknown = Reflect.get(idle, "timeoutMs");
      if (typeof timeoutMs !== "number") {
        throw new TypeError(`${label}: an idle trigger must declare timeoutMs as a number`);
      }
      if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
        throw new Error(
          `${label}: an idle trigger timeoutMs must be a positive integer number of milliseconds: ${timeoutMs}`,
        );
      }
      return { idle: { timeoutMs } };
    }
    const [unknown] = keys;
    if (unknown !== undefined) {
      throw new Error(
        `${label}: unknown trigger key "${unknown}": a trigger object declares media or idle`,
      );
    }
  }
  throw new TypeError(
    `${label}: trigger must be "load", "idle", "visible", "only", "none", { media: "<query>" }, or { idle: { timeoutMs } }`,
  );
}

export function assertIslandOptions(options: unknown): HydrateTrigger {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError(
      'defineIsland: declare the hydration trigger, as in defineIsland(Component, { trigger: "load" })',
    );
  }
  const keys = Object.keys(options);
  const unknown = keys.find((key) => key !== "trigger");
  if (unknown !== undefined) {
    throw new Error(`defineIsland: unknown option "${unknown}": known options are trigger`);
  }
  const trigger: unknown = Reflect.get(options, "trigger");
  if (trigger === undefined) {
    throw new TypeError(
      'defineIsland: declare the hydration trigger, as in defineIsland(Component, { trigger: "load" })',
    );
  }
  return assertTrigger(trigger, "defineIsland");
}

export function idleTimeoutMs(trigger: HydrateTrigger): number | undefined {
  if (trigger === "idle") {
    return DEFAULT_IDLE_TIMEOUT_MS;
  }
  if (typeof trigger === "object" && "idle" in trigger) {
    return trigger.idle.timeoutMs;
  }
  return undefined;
}

export function triggerToString(trigger: HydrateTrigger): string {
  if (typeof trigger === "string") {
    return trigger;
  }
  return "media" in trigger ? `media:${trigger.media}` : `idle:${trigger.idle.timeoutMs}`;
}

export function parseTrigger(text: string): HydrateTrigger {
  if (
    text === "load" ||
    text === "idle" ||
    text === "visible" ||
    text === "only" ||
    text === "none"
  ) {
    return text;
  }
  if (text.startsWith("media:")) {
    return { media: text.slice("media:".length) };
  }
  if (text.startsWith("idle:")) {
    const timeoutMs = Number(text.slice("idle:".length));
    if (Number.isInteger(timeoutMs) && timeoutMs > 0) {
      return { idle: { timeoutMs } };
    }
  }
  throw new Error(
    `unknown hydrate trigger ${JSON.stringify(text)}: known triggers are load, idle, visible, only, none, media:<query>, and idle:<timeoutMs>`,
  );
}

export interface IslandInstance {
  id: number;
  name: string;
  src: string;
  trigger: string;
  props: string;
}
