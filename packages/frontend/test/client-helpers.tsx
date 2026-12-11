import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { expect } from "vite-plus/test";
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
