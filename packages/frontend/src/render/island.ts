import {
  type ComponentChildren,
  type ComponentType,
  type FunctionComponent,
  createContext,
  h,
} from "preact";
import { useContext } from "preact/hooks";
import { serialize } from "../serializer.ts";

export type HydrateTrigger = "load" | "idle" | "visible" | "only" | { media: string };

export function triggerToString(trigger: HydrateTrigger): string {
  return typeof trigger === "string" ? trigger : `media:${trigger.media}`;
}

export function parseTrigger(text: string): HydrateTrigger {
  if (text === "load" || text === "idle" || text === "visible" || text === "only") {
    return text;
  }
  if (text.startsWith("media:")) {
    return { media: text.slice("media:".length) };
  }
  throw new Error(`unknown hydrate trigger: ${text}`);
}

export interface IslandInstance {
  id: number;
  name: string;
  src: string;
  trigger: string;
  props: string;
}

export interface IslandInfo {
  name: string;
  src: string;
}

export interface IslandDefinition<Props> {
  component: ComponentType<Props>;
  trigger: HydrateTrigger;
}

export interface IslandIdentity {
  trigger: HydrateTrigger;
}

export type IslandComponent<Props> = FunctionComponent<Props> & {
  definition: IslandDefinition<Props>;
};

export type IslandInfoResolver = (definition: IslandIdentity) => IslandInfo | undefined;

export interface IslandCollector {
  register(definition: IslandIdentity, props: unknown): { id: number; name: string; src: string };
  instances: IslandInstance[];
}

export function createIslandCollector(resolveInfo?: IslandInfoResolver): IslandCollector {
  const instances: IslandInstance[] = [];
  return {
    instances,
    register(definition, props): { id: number; name: string; src: string } {
      const info = resolveInfo?.(definition);
      if (info === undefined) {
        throw new Error(
          "island is not registered: its module is not an islands/ file known to this build",
        );
      }
      const id = instances.length;
      instances.push({
        id,
        name: info.name,
        src: info.src,
        props: serialize(props),
        trigger: triggerToString(definition.trigger),
      });
      return { id, name: info.name, src: info.src };
    },
  };
}

export const IslandContext = createContext<IslandCollector | null>(null);

const ISLAND_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;

export function islandNameFromFile(relPath: string): string {
  const base = relPath.replaceAll("\\", "/").replace(/^.*\//u, "");
  const name = base.replace(/\.(?:tsx|ts|jsx|js)$/u, "");
  if (!ISLAND_NAME.test(name)) {
    throw new Error(`invalid island file name: ${relPath}`);
  }
  return name;
}

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options?: { trigger?: HydrateTrigger },
): IslandComponent<Props> {
  const trigger = options?.trigger ?? "load";
  const definition: IslandDefinition<Props> = { component, trigger };
  const Island = Object.assign(
    (props: Props) => {
      const collector = useContext(IslandContext);
      if (collector === null) {
        return h(component, props);
      }
      const rest: Props & { children?: ComponentChildren } = { ...props };
      const { children } = rest;
      delete rest.children;
      const { id, name, src } = collector.register(definition, rest);
      return h(
        "kamski-island",
        {
          "data-kamski-island": name,
          "data-kamski-id": String(id),
          "data-kamski-src": src,
          "data-kamski-trigger": triggerToString(trigger),
        },
        h(component, rest),
        ...(children === undefined ? [] : [h("kamski-children", null, children)]),
      );
    },
    { definition },
  );
  return Island;
}
