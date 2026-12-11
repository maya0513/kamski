import { h, hydrate, render, type ComponentType } from "preact";
import {
  parseTrigger,
  triggerToString,
  type HydrateTrigger,
  type IslandInstance,
} from "../render/island.ts";
import { deserialize, SerializeError, SignalDeserializeError } from "../serializer.ts";

export { SerializeError, SignalDeserializeError } from "../serializer.ts";

export {
  ApiError,
  clearCsrfToken,
  createApiClient,
  isValidationFailure,
  readCsrfToken,
  ValidationError,
  type ApiBodyField,
  type ApiCallEvents,
  type ApiCallInput,
  type ApiCallOutput,
  type ApiClient,
  type ApiClientOptions,
  type ApiEventSource,
  type ApiEventSourceFactory,
  type ApiFetch,
  type ApiRequestInput,
  type ApiRouteData,
  type SseHandlersOf,
  type SseListener,
  type SseSubscription,
  type ValidationIssue,
} from "./api-client.ts";
export {
  bindForm,
  createFormControls,
  validationIssuesByField,
  type BindFormOptions,
  type FormControls,
  type FormFieldBinding,
  type FormFields,
  type FormFieldValue,
  type FormValues,
  type FormValuesOf,
} from "./form.ts";
export { sharedState } from "./shared-state.ts";

export type IslandPayloadEntry = IslandInstance;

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

function parsePayloadJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    throw new TypeError("kamski payload is not valid JSON", { cause: error });
  }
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
  const parsed = parsePayloadJson(text);
  if (!Array.isArray(parsed)) {
    throw new TypeError("kamski payload must be an array");
  }
  return parsed.map((entry, index) => {
    if (!isPayloadEntry(entry)) {
      throw new TypeError(`invalid kamski payload entry at index ${index}`);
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
  importModule?(src: string): Promise<unknown>;
}

export type NavigationFetchHtml = (url: string) => Promise<string>;
export type NavigationRemount = (url: string) => void;
export type NavigationFallback = (url: string) => void;

export interface ClientNavigationOptions {
  fetchHtml?: NavigationFetchHtml;
  remount?: NavigationRemount;
  fallback?: NavigationFallback;
}

export function installClientNavigation(options?: ClientNavigationOptions): () => void {
  const fetchHtml =
      options?.fetchHtml ??
      (async (url: string): Promise<string> => {
        const response = await globalThis.fetch(url, {
          headers: { "x-kamski-navigation": "1" },
        });
        if (!response.ok) {
          throw new Error(`navigation fetch failed: ${response.status}`);
        }
        const text = await response.text();
        return text;
      }),
    fallback =
      options?.fallback ??
      ((url: string): void => {
        globalThis.location.assign(url);
      }),
    remount =
      options?.remount ??
      ((url: string): void => {
        mountIslands().then(undefined, () => {
          fallback(url);
        });
      });
  const navigate = async (url: string, push: boolean): Promise<boolean> => {
    try {
      const html = await fetchHtml(url),
        doc = new DOMParser().parseFromString(html, "text/html");
      for (const script of doc.querySelectorAll("script[src]")) {
        script.remove();
      }
      document.title = doc.title;
      document.body.replaceWith(doc.body);
      if (push) {
        globalThis.history.pushState(null, "", url);
      }
      globalThis.scrollTo(0, 0);
      remount(url);
      return true;
    } catch {
      return false;
    }
  };
  const startNavigation = (url: string, push: boolean): void => {
    navigate(url, push)
      .then((ok) => {
        if (!ok) {
          fallback(url);
        }
      })
      .catch((error: unknown) => {
        console.error(error);
      });
  };
  const onClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (anchor === null || anchor.hasAttribute("download")) {
      return;
    }
    const targetAttr = anchor.getAttribute("target");
    if (targetAttr !== null && targetAttr !== "_self") {
      return;
    }
    const url = new URL(anchor.href),
      here = globalThis.location;
    if (url.origin !== here.origin) {
      return;
    }
    if (url.pathname === here.pathname && url.search === here.search) {
      return;
    }
    event.preventDefault();
    startNavigation(`${url.pathname}${url.search}${url.hash}`, true);
  };
  const onPopState = (): void => {
    const here = globalThis.location;
    startNavigation(`${here.pathname}${here.search}${here.hash}`, false);
  };
  document.addEventListener("click", onClick);
  globalThis.addEventListener("popstate", onPopState);
  return (): void => {
    document.removeEventListener("click", onClick);
    globalThis.removeEventListener("popstate", onPopState);
  };
}

async function defaultImportModule(src: string): Promise<unknown> {
  const mod: unknown = await import(src);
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

function decodeEntryProps(
  entry: IslandPayloadEntry,
  createSignal: ((value: unknown) => unknown) | undefined,
  wrapSignalErrors: boolean,
): unknown {
  try {
    const decoded: unknown = deserialize(entry.props, { createSignal });
    return decoded;
  } catch (error) {
    if (error instanceof SignalDeserializeError && !wrapSignalErrors) {
      throw error;
    }
    throw new SerializeError(`island props could not be deserialized: ${entry.name}#${entry.id}`, {
      cause: error,
    });
  }
}

async function decodeIslandProps(
  payload: IslandPayloadEntry[],
): Promise<Record<string, unknown>[]> {
  const decodeAll = (
    createSignal: ((value: unknown) => unknown) | undefined,
    wrapSignalErrors: boolean,
  ): Record<string, unknown>[] =>
    payload.map((entry) => {
      const decoded = decodeEntryProps(entry, createSignal, wrapSignalErrors);
      if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
        throw new TypeError(`island props must be an object: ${entry.name}#${entry.id}`);
      }
      return decoded as Record<string, unknown>;
    });
  try {
    return decodeAll(undefined, false);
  } catch (error) {
    if (!(error instanceof SignalDeserializeError)) {
      throw error;
    }
    const { signal } = await import("@preact/signals");
    return decodeAll((value) => signal(value), true);
  }
}

function parseIslandTrigger(entry: IslandPayloadEntry): HydrateTrigger {
  try {
    return parseTrigger(entry.trigger);
  } catch (error) {
    throw new Error(
      `island ${entry.name}#${entry.id} has an invalid hydrate trigger: ${entry.trigger}`,
      { cause: error },
    );
  }
}

export async function mountIslands(options?: MountIslandsOptions): Promise<number> {
  const root = options?.root ?? document;
  const payload = readPayload(root);
  const elements = new Map<string, Element>();
  for (const el of root.querySelectorAll<HTMLElement>("kamski-island")) {
    elements.set(String(el.dataset.kamskiId), el);
  }
  const allProps = await decodeIslandProps(payload);
  const immediate: Promise<void>[] = [];
  let scheduled = 0;
  for (const [index, entry] of payload.entries()) {
    const el = elements.get(String(entry.id));
    if (el === undefined) {
      throw new Error(`island element not found: ${entry.name}#${entry.id}`);
    }
    const trigger = parseIslandTrigger(entry);
    const props = allProps[index] as Record<string, unknown>;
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
    immediate.push(...fired);
    scheduled += 1;
  }
  await Promise.all(immediate);
  return scheduled;
}
