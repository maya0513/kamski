/**
 * クライアント loader：ページに存在する island を、その island 自身の
 * モジュールとともに目覚めさせる。
 *
 * 習った相手：Luna（island ごとにモジュールの URL があり、小さな
 * loader が要素を走査してモジュールを個別に読み込む。同一性は
 * レジストリの名前ではなくモジュールそのもの）と Astro（トリガーは
 * 具体的なブラウザのスケジューリング API に対応する：load → 即時、
 * idle → requestIdleCallback、visible → IntersectionObserver、
 * media → matchMedia）。island の props はページのペイロードから
 * デコードされる（Fresh）。
 */
import { h, hydrate, render, type ComponentType } from "preact";
import { parseTrigger, triggerToString, type HydrateTrigger } from "./island.ts";
import { deserialize } from "./serializer.ts";

export * from "./api-client.ts";
export * from "./form.ts";

export interface IslandPayloadEntry {
  id: number;
  name: string;
  src: string;
  trigger: string;
  props: string;
}

function isPayloadEntry(value: unknown): value is IslandPayloadEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "number" &&
    typeof entry.name === "string" &&
    typeof entry.src === "string" &&
    typeof entry.trigger === "string" &&
    typeof entry.props === "string"
  );
}

export function readPayload(root: ParentNode): IslandPayloadEntry[] {
  const script = root.querySelector("script[data-kamski-payload]");
  if (script === null) {
    return [];
  }
  const text = script.textContent.trim();
  if (text === "") {
    return [];
  }
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new TypeError("kamski payload must be an array");
  }
  return parsed.map((entry) => {
    if (!isPayloadEntry(entry)) {
      throw new TypeError("invalid kamski payload entry");
    }
    return entry;
  });
}

interface IdleDeadlineHost {
  requestIdleCallback?(callback: () => void): number;
}

export function scheduleHydration(trigger: HydrateTrigger, el: Element, task: () => void): void {
  if (trigger === "load" || trigger === "only") {
    task();
    return;
  }
  if (trigger === "idle") {
    const host = globalThis as IdleDeadlineHost;
    if (host.requestIdleCallback === undefined) {
      setTimeout(task, 200);
    } else {
      host.requestIdleCallback(task);
    }
    return;
  }
  if (trigger === "visible") {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer.disconnect();
          task();
        }
      }
    });
    observer.observe(el);
    return;
  }
  const mql = globalThis.matchMedia(trigger.media);
  if (mql.matches) {
    task();
    return;
  }
  const onChange = (event: MediaQueryListEvent): void => {
    if (event.matches) {
      mql.removeEventListener("change", onChange);
      task();
    }
  };
  mql.addEventListener("change", onChange);
}

export interface MountIslandsOptions {
  root?: ParentNode;
  /** Island モジュールの読み込み方法（テストで差し替えられるよう注入可能にする）。 */
  importModule?(src: string): Promise<unknown>;
}

async function defaultImportModule(src: string): Promise<unknown> {
  const mod: unknown = await import(
    /* @vite-ignore */
    src
  );
  return mod;
}

function componentFromModule(mod: unknown, entry: IslandPayloadEntry): ComponentType<never> {
  if (typeof mod !== "object" || mod === null || !("default" in mod)) {
    throw new TypeError(`island module has no default export: ${entry.name} (${entry.src})`);
  }
  const component = mod.default;
  if (typeof component !== "function" && typeof component !== "object") {
    throw new TypeError(`island module default is not a component: ${entry.name} (${entry.src})`);
  }
  return component as ComponentType<never>;
}

export async function mountIslands(options?: MountIslandsOptions): Promise<number> {
  const root = options?.root ?? document;
  const payload = readPayload(root);
  // 走査は一度だけにし、island 要素を id で引ける形にする。
  // 以前は payload の件数だけ文書全体への querySelector を
  // 繰り返しており、island の多いページでは走査が増えていた。
  const elements = new Map<string, Element>();
  for (const el of root.querySelectorAll<HTMLElement>("kamski-island")) {
    // 識別子を持たない要素は "undefined" のキーに入るだけで、
    // 数値の id しかない payload から引かれることはない。
    elements.set(String(el.dataset.kamskiId), el);
  }
  const immediate: Promise<void>[] = [];
  let scheduled = 0;
  for (const entry of payload) {
    const el = elements.get(String(entry.id));
    if (el === undefined) {
      throw new Error(`island element not found: ${entry.name}#${entry.id}`);
    }
    const trigger = parseTrigger(entry.trigger);
    const decoded = deserialize(entry.props);
    if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
      throw new TypeError(`island props must be an object: ${entry.name}#${entry.id}`);
    }
    const props = decoded as Record<string, unknown>;
    const fired: Promise<void>[] = [];
    scheduleHydration(trigger, el, (): void => {
      fired.push(
        (async (): Promise<void> => {
          const mod =
            options?.importModule === undefined
              ? await defaultImportModule(entry.src)
              : await options.importModule(entry.src);
          const component = componentFromModule(mod, entry);
          const vnode = h(component, props as never);
          // Children は SSR された静的 DOM であり、コンポーネントの
          // 描画対象ではない。突き合わせの対象から外すため、いったん
          // 取り外し、ハイドレーション後に末尾へ戻す。
          const childrenEl = [...el.children].find((child) => child.tagName === "KAMSKI-CHILDREN");
          childrenEl?.remove();
          if (triggerToString(trigger) === "only") {
            render(vnode, el);
          } else {
            hydrate(vnode, el);
          }
          if (childrenEl !== undefined) {
            el.append(childrenEl);
          }
        })(),
      );
    });
    // Load / only は scheduleHydration がその場でタスクを呼ぶ。その分の
    // 完了（と失敗）は mountIslands の呼び出し側に返す。遅延トリガーの
    // タスクは発火時点まで promise が生まれないので、ここでは待たない。
    immediate.push(...fired);
    scheduled += 1;
  }
  await Promise.all(immediate);
  return scheduled;
}
