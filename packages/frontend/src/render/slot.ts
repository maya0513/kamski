import {
  Component,
  Fragment,
  h,
  type ComponentChildren,
  type ComponentType,
  type VNode,
} from "preact";

import type { LayoutProps } from "../routing/manifest.ts";

export interface SlotProps {
  name?: string;
  children?: ComponentChildren;
}

export function Slot(props: SlotProps): VNode {
  return h(Fragment, null, props.children);
}

export interface PageComposition {
  content: VNode;
  slots: Record<string, ComponentChildren>;
}

export function composePage(
  component: ComponentType<Record<string, unknown>>,
  props: Record<string, unknown>,
  extract: boolean,
): PageComposition {
  if (!extract || !isFunctionComponent(component)) {
    return { content: h(component, props), slots: {} };
  }
  const tree = (component as (pageProps: Record<string, unknown>) => ComponentChildren)(props);
  if (!isVNode(tree)) {
    return { content: h(Fragment, null, tree), slots: {} };
  }
  return extractSlots(tree);
}

function isFunctionComponent(
  component: ComponentType<Record<string, unknown>>,
): component is (pageProps: Record<string, unknown>) => ComponentChildren {
  return typeof component === "function" && !(component.prototype instanceof Component);
}

function isVNode(value: ComponentChildren): value is VNode {
  return typeof value === "object" && value !== null && "type" in value && "props" in value;
}

function isSlotNode(node: ComponentChildren): node is VNode<SlotProps> {
  return isVNode(node) && node.type === Slot;
}

function extractSlots(tree: VNode): PageComposition {
  const root = tree as VNode<SlotProps>;
  const collected = new Map<string, ComponentChildren[]>();
  const addSlot = (name: string, children: ComponentChildren): void => {
    const list = collected.get(name);
    if (list === undefined) {
      collected.set(name, [children]);
    } else {
      list.push(children);
    }
  };
  const content = contentOf(root, addSlot);
  const slots: Record<string, ComponentChildren> = Object.create(null) as Record<
    string,
    ComponentChildren
  >;
  for (const [name, list] of collected) {
    slots[name] = list.length === 1 ? list[0] : h(Fragment, null, ...list);
  }
  return { content, slots };
}

function contentOf(
  root: VNode<SlotProps>,
  addSlot: (name: string, children: ComponentChildren) => void,
): VNode {
  if (root.type === Slot) {
    if (root.props.name === undefined) {
      return h(Fragment, null, root.props.children);
    }
    addSlot(root.props.name, root.props.children);
    return h(Fragment, null);
  }
  if (root.type !== Fragment) {
    return root;
  }
  const children: ComponentChildren[] = [root.props.children].flat();
  const rest: ComponentChildren[] = [];
  for (const child of children) {
    if (isSlotNode(child) && child.props.name !== undefined) {
      addSlot(child.props.name, child.props.children);
    } else if (isSlotNode(child)) {
      rest.push(child.props.children);
    } else {
      rest.push(child);
    }
  }
  return h(Fragment, null, ...rest);
}

function isLayoutFunction(
  component: ComponentType<LayoutProps<never>>,
): component is (props: LayoutProps) => ComponentChildren {
  return typeof component === "function" && !(component.prototype instanceof Component);
}

export function layoutElement(
  component: ComponentType<LayoutProps<never>>,
  props: LayoutProps<string, Record<string, string | string[]>>,
  content: ComponentChildren,
): VNode<LayoutProps<string, Record<string, string | string[]>>> {
  if (!isLayoutFunction(component)) {
    throw new TypeError("layout must be a component function");
  }
  return h(component, props as LayoutProps, content) as VNode<
    LayoutProps<string, Record<string, string | string[]>>
  >;
}
