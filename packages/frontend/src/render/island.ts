import {
  type ComponentChildren,
  type ComponentType,
  type FunctionComponent,
  createContext,
  h,
} from "preact";
import { useContext } from "preact/hooks";
import { serialize } from "../serializer.ts";
import {
  assertIslandOptions,
  assertTrigger,
  triggerToString,
  type HydrateTrigger,
  type IslandInstance,
} from "./island-trigger.ts";

export {
  parseTrigger,
  triggerToString,
  type HydrateTrigger,
  type IslandInstance,
} from "./island-trigger.ts";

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

export type IslandComponent<Props> = FunctionComponent<
  Props & { children?: ComponentChildren; hydrate?: HydrateTrigger }
> & {
  definition: IslandDefinition<Props>;
};

export function resolveIslandTrigger(
  definition: IslandIdentity,
  hydrate: HydrateTrigger | undefined,
): HydrateTrigger {
  if (hydrate === undefined) {
    return definition.trigger;
  }
  const trigger = assertTrigger(hydrate, "island hydrate prop");
  if (definition.trigger === "none" && trigger !== "none") {
    throw new Error(
      'island hydrate prop cannot enable hydration: the island definition declares trigger "none", so no client JavaScript is emitted for it; change the definition trigger to declare hydration',
    );
  }
  return trigger;
}

export type IslandInfoResolver = (definition: IslandIdentity) => IslandInfo | undefined;

export interface IslandCollector {
  register(definition: IslandIdentity, props: unknown, trigger?: HydrateTrigger): IslandInstance;
  instances: IslandInstance[];
}

const triggerTextByDefinition = new WeakMap<object, string>();

function triggerTextFor(definition: IslandIdentity): string {
  let text = triggerTextByDefinition.get(definition);
  if (text === undefined) {
    text = triggerToString(definition.trigger);
    triggerTextByDefinition.set(definition, text);
  }
  return text;
}

export function createIslandCollector(resolveInfo?: IslandInfoResolver): IslandCollector {
  const instances: IslandInstance[] = [];
  return {
    instances,
    register(definition, props, trigger): IslandInstance {
      const info = resolveInfo?.(definition);
      if (info === undefined) {
        throw new Error(
          "island is not registered: its module is not an islands/ file known to this build",
        );
      }
      const instance: IslandInstance = {
        id: instances.length,
        name: info.name,
        src: info.src,
        props: serialize(props),
        trigger: trigger === undefined ? triggerTextFor(definition) : triggerToString(trigger),
      };
      instances.push(instance);
      return instance;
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
  options: { trigger: HydrateTrigger },
): IslandComponent<Props> {
  const trigger = assertIslandOptions(options);
  const definition: IslandDefinition<Props> = { component, trigger };
  const Island = Object.assign(
    (props: Props & { children?: ComponentChildren; hydrate?: HydrateTrigger }) => {
      const collector = useContext(IslandContext);
      const effective = resolveIslandTrigger(definition, props.hydrate);
      const copied: Props & { children?: ComponentChildren; hydrate?: HydrateTrigger } = {
        ...props,
      };
      delete copied.hydrate;
      if (effective === "none" || collector === null) {
        return h(component, copied);
      }
      const { children } = copied;
      delete copied.children;
      const rest = copied;
      const { id, name, src } = collector.register(definition, rest, effective);
      return h(
        "kamski-island",
        {
          "data-kamski-island": name,
          "data-kamski-id": String(id),
          "data-kamski-src": src,
          "data-kamski-trigger": triggerToString(effective),
        },
        h(component, rest),
        ...(children === undefined ? [] : [h("kamski-children", null, children)]),
      );
    },
    { definition },
  );
  return Island;
}
