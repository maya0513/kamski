import { Component, Fragment, h, type ComponentChildren, type ComponentType } from "preact";
import type { LayoutProps } from "../routing/page-declaration.ts";

export interface SlotProps {
  children?: ComponentChildren | undefined;
  name?: string | undefined;
}

export function Slot(props: SlotProps): ComponentChildren {
  return props.children ?? null;
}

export interface AnyVNode {
  key?: string | number | null | undefined;
  props: object;
  type: unknown;
}

function isVNode(value: unknown): value is AnyVNode {
  return typeof value === "object" && value !== null && "type" in value && "props" in value;
}

function isClassComponent(component: ComponentType<never>): boolean {
  const proto: unknown = (component as { prototype?: unknown }).prototype;
  return (
    typeof proto === "object" &&
    proto !== null &&
    (proto instanceof Component || Object.getPrototypeOf(proto) === Component.prototype)
  );
}

export interface ComposedPage {
  content: AnyVNode;
  slots: Record<string, ComponentChildren>;
}

export function composePage(
  component: ComponentType<never>,
  props: Record<string, unknown>,
  extractSlots: boolean,
): ComposedPage {
  if (!extractSlots || isClassComponent(component)) {
    return { content: h(component as never, props as never), slots: {} };
  }
  const result: unknown = (component as (props: Record<string, unknown>) => unknown)(props);
  if (!isVNode(result)) {
    return { content: h(Fragment, null, result as ComponentChildren), slots: {} };
  }
  if (result.type !== Fragment && result.type !== Slot) {
    return { content: result, slots: {} };
  }
  const collect = (
    node: AnyVNode,
  ): { content: ComponentChildren[]; slots: Record<string, ComponentChildren[]> } => {
    const slots: Record<string, ComponentChildren[]> = {},
      content: ComponentChildren[] = [];
    const children =
      node.type === Fragment
        ? ((node.props as { children?: ComponentChildren | undefined }).children ?? [])
        : [node];
    for (const child of Array.isArray(children) ? children : [children]) {
      if (isVNode(child) && child.type === Slot) {
        const slotProps = child.props as SlotProps;
        if (slotProps.name === undefined) {
          content.push(child as ComponentChildren);
        } else {
          const existing = slots[slotProps.name] ?? [];
          existing.push(slotProps.children ?? null);
          slots[slotProps.name] = existing;
        }
      } else {
        content.push(child as ComponentChildren);
      }
    }
    return { content, slots };
  };
  const { content, slots } = collect(result),
    slotRecord: Record<string, ComponentChildren> = {};
  for (const [name, parts] of Object.entries(slots)) {
    Object.defineProperty(slotRecord, name, {
      configurable: true,
      enumerable: true,
      value: parts.length === 1 ? parts[0] : h(Fragment, null, ...parts),
      writable: true,
    });
  }
  return {
    content: h(Fragment, null, ...content),
    slots: slotRecord,
  };
}

export function layoutElement(
  layout: ComponentType<LayoutProps>,
  props: Omit<LayoutProps, "children">,
  content: ComponentChildren,
): ComponentChildren {
  if (isClassComponent(layout as ComponentType<never>)) {
    throw new TypeError("layout must be a component function, not a class component");
  }
  return h(layout, props, content);
}
