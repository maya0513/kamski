import { h, type ComponentType, type VNode } from "preact";

export { Fragment } from "preact";

type JsxProps = Record<string, unknown> | null;

export function jsx(
  type: string | ComponentType<never>,
  props: JsxProps,
  key?: string | number,
): VNode {
  return h(type as never, (key === undefined ? props : { ...props, key }) as never);
}

export const jsxs = jsx;
export const jsxDEV = jsx;
