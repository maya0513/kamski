import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { expect, vi } from "vite-plus/test";
import type { ClientRouteMatch } from "../src/client/route-table.ts";
import type { ClientRoute } from "../src/routing/navigation.ts";
import { serialize } from "../src/serializer.ts";

export function Counter(props: { initial: number }): VNode {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export function setupPage(
  trigger: string,
  props: unknown,
  options?: { ssr?: string; src?: string },
): void {
  const ssr = options?.ssr ?? '<button type="button">count 3</button>';
  const src = options?.src ?? "/assets/islands/Counter.js";
  document.body.innerHTML = [
    `<kamski-island data-kamski-island="Counter" data-kamski-id="0" data-kamski-trigger="${trigger}">${ssr}</kamski-island>`,
    `<script type="application/json" data-kamski-payload>${JSON.stringify([
      { id: 0, name: "Counter", src, props: serialize(props), trigger },
    ])}</script>`,
  ].join("");
}

export async function importCounter(src: string): Promise<unknown> {
  expect(src).toBe("/assets/islands/Counter.js");
  await Promise.resolve();
  return { default: Counter };
}

export function itemMatch(
  pattern = "/items/[id]",
  params?: Record<string, string>,
): ClientRouteMatch {
  return {
    locale: "en",
    params: params ?? { id: "7" },
    pathname: "/items/7",
    route: {
      layout: "/",
      navigation: "spa",
      pattern,
      render: "client",
      src: "/assets/pages/item.js",
    },
  };
}

export function setupClientRoot(historyPath?: string): HTMLDivElement {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = '<div data-kamski-client-root=""></div>';
  const found = document.querySelector<HTMLDivElement>("[data-kamski-client-root]");
  if (found === null) {
    throw new TypeError("client root missing");
  }
  if (historyPath !== undefined) {
    globalThis.history.pushState(null, "", historyPath);
  }
  return found;
}

export function resetClientRoot(): void {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
}

export function submitForm(form: HTMLFormElement): boolean {
  return form.dispatchEvent(new Event("submit", { cancelable: true }));
}

export function query(selector: string): Element {
  const el = document.querySelector(selector);
  if (el === null) {
    throw new TypeError("missing element");
  }
  return el;
}

export function clickLink(href: string): MouseEvent {
  const anchor = document.querySelector(`a[href="${href}"]`);
  if (anchor === null) {
    throw new TypeError(`link ${href} missing`);
  }
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  anchor.dispatchEvent(event);
  return event;
}

export const spaRoutes: ClientRoute[] = [
  { layout: "/", navigation: "swap", pattern: "/", render: "static" },
  { layout: "/", navigation: "swap", pattern: "/guide", render: "static" },
  { layout: "/", navigation: "document", pattern: "/about", render: "server" },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items",
    render: "client",
    src: "/assets/pages/items.js",
  },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items/[id]",
    render: "client",
    src: "/assets/pages/item.js",
  },
  {
    layout: "/app",
    navigation: "document",
    pattern: "/app/print",
    render: "client",
    src: "/assets/pages/print.js",
  },
  {
    layout: "/admin",
    navigation: "spa",
    pattern: "/admin",
    render: "client",
    src: "/assets/pages/admin.js",
  },
];
