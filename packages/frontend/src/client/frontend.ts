import { h, type ComponentChildren, type ComponentType } from "preact";
import type { IslandComponent, IslandDefinition } from "../render/island.ts";
import type { HydrateTrigger } from "../render/island-trigger.ts";

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options?: { trigger?: HydrateTrigger },
): IslandComponent<Props> {
  const definition: IslandDefinition<Props> = {
    component,
    trigger: options?.trigger ?? "load",
  };
  return Object.assign((props: Props & { children?: ComponentChildren }) => h(component, props), {
    definition,
  });
}

export * from "../public.ts";
