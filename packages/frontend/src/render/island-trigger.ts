export type HydrateTrigger = "load" | "idle" | "visible" | "only" | "none" | { media: string };

const TRIGGER_NAMES = ["load", "idle", "visible", "only", "none"] as const;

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
  if (typeof trigger === "string") {
    const name = TRIGGER_NAMES.find((candidate) => candidate === trigger);
    if (name !== undefined) {
      return name;
    }
    throw new Error(
      `defineIsland: unknown hydrate trigger ${JSON.stringify(trigger)}: known triggers are load, idle, visible, only, none, and { media: "<query>" }`,
    );
  }
  if (typeof trigger === "object" && trigger !== null && !Array.isArray(trigger)) {
    const mediaKeys = Object.keys(trigger);
    const unknownMedia = mediaKeys.find((key) => key !== "media");
    if (unknownMedia !== undefined) {
      throw new Error(
        `defineIsland: unknown trigger key "${unknownMedia}": a media trigger declares only media`,
      );
    }
    const media: unknown = Reflect.get(trigger, "media");
    if (typeof media !== "string") {
      throw new TypeError("defineIsland: a media trigger must declare media as a string query");
    }
    if (media.trim() === "") {
      throw new Error("defineIsland: a media trigger must declare a non-empty media query");
    }
    return { media };
  }
  throw new TypeError(
    'defineIsland: trigger must be "load", "idle", "visible", "only", "none", or { media: "<query>" }',
  );
}

export function triggerToString(trigger: HydrateTrigger): string {
  return typeof trigger === "string" ? trigger : `media:${trigger.media}`;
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
  throw new Error(
    `unknown hydrate trigger ${JSON.stringify(text)}: known triggers are load, idle, visible, only, none, and media:<query>`,
  );
}

export interface IslandInstance {
  id: number;
  name: string;
  src: string;
  trigger: string;
  props: string;
}
