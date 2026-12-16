import { h, type ComponentChildren, type ComponentType } from "preact";
import type { IslandComponent, IslandDefinition } from "../render/island.ts";
import { assertIslandOptions, type HydrateTrigger } from "../render/island-trigger.ts";

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options: { trigger: HydrateTrigger },
): IslandComponent<Props> {
  const definition: IslandDefinition<Props> = {
    component,
    trigger: assertIslandOptions(options),
  };
  return Object.assign((props: Props & { children?: ComponentChildren }) => h(component, props), {
    definition,
  });
}

export * from "../public.ts";
