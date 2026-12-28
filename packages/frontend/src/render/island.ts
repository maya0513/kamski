import { createContext, Fragment, h, type ComponentChildren, type ComponentType } from "preact";
import { useContext } from "preact/hooks";
import { isRecord } from "../config-helpers.ts";
import { lastPathSegment } from "../escape.ts";
import { serialize } from "../serializer.ts";
import { triggerToString, validateTrigger, type HydrateTrigger } from "./island-trigger.ts";

export { parseTrigger, triggerToString, type HydrateTrigger } from "./island-trigger.ts";

export interface IslandDefinition<Props = Record<string, unknown>> {
  component: ComponentType<Props>;
  trigger: HydrateTrigger;
}

export type IslandComponent<Props extends object> = ((
  props: Props & { children?: ComponentChildren | undefined; hydrate?: HydrateTrigger | undefined },
) => ComponentChildren) & { definition: IslandDefinition<Props> };

export interface IslandDefinitionLike {
  component: unknown;
  trigger: HydrateTrigger;
}

export interface IslandInfo {
  name: string;
  src: string;
}

export interface IslandInstance {
  id: number;
  name: string;
  props: string;
  src: string;
  trigger: string;
}

export interface IslandCollector {
  instances: IslandInstance[];
  register<Props>(
    definition: IslandDefinition<Props>,
    props: unknown,
    trigger?: HydrateTrigger,
  ): IslandInstance;
}

export function createIslandCollector(
  resolve: (definition: IslandDefinitionLike) => IslandInfo | undefined,
): IslandCollector {
  const instances: IslandInstance[] = [];
  return {
    instances,
    register(definition, props, trigger): IslandInstance {
      const info = resolve(definition);
      if (info === undefined) {
        throw new Error(
          "island is not registered in the build's island map: declare it under the islands directory",
        );
      }
      const instance: IslandInstance = {
        id: instances.length,
        name: info.name,
        props: serialize(props),
        src: info.src,
        trigger: triggerToString(trigger ?? definition.trigger),
      };
      instances.push(instance);
      return instance;
    },
  };
}

export const IslandCollectorContext = createContext<IslandCollector | null>(null);

function readCollector(): IslandCollector | null {
  return useContext(IslandCollectorContext);
}

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options: { trigger: HydrateTrigger },
): IslandComponent<Props> {
  const value: unknown = options;
  if (!isRecord(value) || value.trigger === undefined) {
    throw new TypeError(
      'defineIsland options must declare the hydration trigger: defineIsland(Component, { trigger: "load" })',
    );
  }
  for (const key of Object.keys(value)) {
    if (key !== "trigger") {
      throw new Error(`defineIsland options has an unknown option "${key}"`);
    }
  }
  const definition: IslandDefinition<Props> = {
    component,
    trigger: validateTrigger(value.trigger, "defineIsland"),
  };
  function Island(
    props: Props & {
      children?: ComponentChildren | undefined;
      hydrate?: HydrateTrigger | undefined;
    },
  ): ComponentChildren {
    const { children, hydrate } = props,
      trigger =
        hydrate === undefined
          ? definition.trigger
          : validateTrigger(hydrate, "island hydrate prop");
    if (definition.trigger === "none" && trigger !== "none") {
      throw new Error(
        'island hydrate prop cannot enable hydration on an island declared with trigger "none"',
      );
    }
    const collector = readCollector(),
      restProps: Props = { ...props };
    Reflect.deleteProperty(restProps, "children");
    Reflect.deleteProperty(restProps, "hydrate");
    if (collector === null) {
      return h(definition.component, restProps);
    }
    const rendered: ComponentChildren = h(definition.component, restProps);
    if (trigger === "none") {
      return children === undefined
        ? rendered
        : h(Fragment, null, rendered, h("kamski-children", null, children));
    }
    const instance = collector.register(definition, restProps, trigger);
    return h(
      "kamski-island",
      {
        "data-kamski-id": String(instance.id),
        "data-kamski-island": instance.name,
        "data-kamski-src": instance.src,
        "data-kamski-trigger": instance.trigger,
      },
      rendered,
      children === undefined ? null : h("kamski-children", null, children),
    );
  }
  return Object.assign(Island, { definition }) as IslandComponent<Props>;
}

const ISLAND_FILE = /^(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\.(?:tsx|ts|jsx|js)$/u;

export function islandNameFromFile(file: string): string {
  const base = lastPathSegment(file),
    match = ISLAND_FILE.exec(base);
  if (match?.groups?.name === undefined) {
    throw new Error(
      `invalid island file name "${file}": name the file after the island component, such as Counter.tsx`,
    );
  }
  return match.groups.name;
}
