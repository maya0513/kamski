/**
 * 名前付きスロット：ページが layout の特定の位置へ内容を渡す仕組み。
 *
 * 習った相手：Astro（ページ側が <slot name="..."> 相当で断片を提供し、
 * layout 側が置き場所を決める）。kamski ではコンパイラを持たないので、
 * ページコンポーネントをフレームワークが直接1回呼んで戻り値のツリーを
 * 受け取り、最上位にある Slot だけを実行時に回収する。回収されなかった
 * Slot は、その場で children を描く通常のコンポーネントとして振る舞う。
 */
import {
  Component,
  Fragment,
  h,
  type ComponentChildren,
  type ComponentType,
  type VNode,
} from "preact";

export interface SlotProps {
  name?: string;
  children?: ComponentChildren;
}

/**
 * Layout の名前付き位置へ渡す内容を包むマーカー。合成時に回収される
 * 対象は、ページが返すツリーの最上位（フラグメントの直下を含む）に
 * あるものだけであり、island の内側など深い場所の Slot は対象外で、
 * その場に children が描かれる。
 */
export function Slot(props: SlotProps): VNode {
  return h(Fragment, null, props.children);
}

export interface PageComposition {
  /** スロットを取り除いたページ本体。 */
  content: VNode;
  /** 名前付きスロットの内容。layout が props.slots で受け取る。 */
  slots: Record<string, ComponentChildren>;
}

/**
 * ページコンポーネントと layout の合成に必要な材料を作る。layout が
 * 適用される場合（extract = true）だけページを直接呼び、最上位の
 * Slot を回収する。直接呼ぶため、ページコンポーネントは props だけ
 * から戻り値を決める純粋な関数でなければならない（hooks は island
 * 側で使う）。クラスコンポーネントは直接呼べないので回収しない。
 */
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
  const slots: Record<string, ComponentChildren> = {};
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
