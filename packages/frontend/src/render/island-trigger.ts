export type HydrateTrigger = "load" | "idle" | "visible" | "only" | "none" | { media: string };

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
