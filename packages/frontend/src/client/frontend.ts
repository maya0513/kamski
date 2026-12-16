import { h, type ComponentChildren, type ComponentType } from "preact";
import {
  resolveIslandTrigger,
  type IslandComponent,
  type IslandDefinition,
} from "../render/island.ts";
import { assertIslandOptions, type HydrateTrigger } from "../render/island-trigger.ts";

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options: { trigger: HydrateTrigger },
): IslandComponent<Props> {
  const definition: IslandDefinition<Props> = {
    component,
    trigger: assertIslandOptions(options),
  };
  return Object.assign(
    (props: Props & { children?: ComponentChildren; hydrate?: HydrateTrigger }) => {
      resolveIslandTrigger(definition, props.hydrate);
      const copied: Props & { children?: ComponentChildren; hydrate?: HydrateTrigger } = {
        ...props,
      };
      delete copied.hydrate;
      return h(component, copied);
    },
    { definition },
  );
}

export * from "../public.ts";
