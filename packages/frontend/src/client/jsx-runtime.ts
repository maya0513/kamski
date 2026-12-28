import { h, type Fragment, type VNode } from "preact";
export { Fragment } from "preact";

export function jsx(
  type: string | typeof Fragment | ((props: never) => VNode),
  props: Record<string, unknown> | null,
  key?: string | number,
): VNode {
  const { ref, ...rest } = props ?? {};
  const vnode = h(type as never, { ...rest, key } as never);
  if (ref !== undefined) {
    vnode.ref = ref as NonNullable<VNode["ref"]>;
  }
  return vnode;
}

export const jsxs = jsx;
export const jsxDEV = jsx;
