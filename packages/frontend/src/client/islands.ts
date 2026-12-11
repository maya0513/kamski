import { h, hydrate, render, type ComponentType } from "preact";
import {
  parseTrigger,
  type HydrateTrigger,
  type IslandInstance,
} from "../render/island-trigger.ts";
import { decodeEncoded } from "../serializer-decode.ts";
import { DEFAULT_MAX_DEPTH, SerializeError, SignalDeserializeError } from "../serializer-format.ts";

export type IslandPayloadEntry = IslandInstance;

function isPayloadEntry(value: unknown): value is IslandPayloadEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "number" &&
    ["name", "src", "trigger", "props"].every((key) => typeof entry[key] === "string") &&
    /^\/(?!\/)[^\s]*$/u.test(entry.src as string)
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

export interface MountIslandsOptions {
  root?: ParentNode;
  importModule?(src: string): Promise<unknown>;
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

function propsError(entry: IslandPayloadEntry, error: unknown): SerializeError {
  return new SerializeError(`island props could not be deserialized: ${entry.name}#${entry.id}`, {
    cause: error,
  });
}

async function prepareEntryProps(
  payload: IslandPayloadEntry[],
): Promise<{ entry: IslandPayloadEntry; root: unknown }[]> {
  const prepared = payload.map((entry) => {
    try {
      const root: unknown = JSON.parse(entry.props);
      return { entry, root };
    } catch (error) {
      throw propsError(entry, error);
    }
  });
  const legacy = prepared.filter(
    ({ root }) => typeof root === "object" && root !== null && !Array.isArray(root),
  );
  if (legacy.length > 0) {
    const { legacyToEncoded } = await import("../serializer-legacy.ts");
    for (const item of legacy) {
      try {
        item.root = legacyToEncoded(item.root, 0, DEFAULT_MAX_DEPTH);
      } catch (error) {
        throw propsError(item.entry, error);
      }
    }
  }
  return prepared;
}

function decodePrepared(args: {
  entry: IslandPayloadEntry;
  root: unknown;
  createSignal: ((value: unknown) => unknown) | undefined;
  wrapSignalErrors: boolean;
}): unknown {
  try {
    return decodeEncoded(args.root, { createSignal: args.createSignal });
  } catch (error) {
    if (error instanceof SignalDeserializeError && !args.wrapSignalErrors) {
      throw error;
    }
    throw propsError(args.entry, error);
  }
}

async function decodeIslandProps(
  payload: IslandPayloadEntry[],
): Promise<Record<string, unknown>[]> {
  const prepared = await prepareEntryProps(payload);
  const decodeAll = (
    createSignal: ((value: unknown) => unknown) | undefined,
    wrapSignalErrors: boolean,
  ): Record<string, unknown>[] =>
    prepared.map(({ entry, root }) => {
      const decoded = decodePrepared({ createSignal, entry, root, wrapSignalErrors });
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
  const payload = readPayload(root),
    elementsById = new Map<string, Element>();
  for (const el of root.querySelectorAll<HTMLElement>("kamski-island[data-kamski-id]")) {
    const id = el.dataset.kamskiId as string;
    if (!elementsById.has(id)) {
      elementsById.set(id, el);
    }
  }
  const allProps = await decodeIslandProps(payload);
  const immediate: Promise<void>[] = [];
  const deferred: [HydrateTrigger, Element, () => void][] = [];
  let scheduled = 0;
  for (const [index, entry] of payload.entries()) {
    const el = elementsById.get(String(entry.id));
    if (el === undefined) {
      throw new Error(`island element not found: ${entry.name}#${entry.id}`);
    }
    const trigger = parseIslandTrigger(entry);
    const props = allProps[index] as Record<string, unknown>;
    const fired: Promise<void>[] = [];
    const task = (): void => {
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
          if (trigger === "only") {
            render(vnode, el);
          } else {
            hydrate(vnode, el);
          }
          if (childrenEl !== undefined) {
            el.append(childrenEl);
          }
        })(),
      );
    };
    if (trigger === "load" || trigger === "only") {
      task();
    } else {
      deferred.push([trigger, el, task]);
    }
    immediate.push(...fired);
    scheduled += 1;
  }
  if (deferred.length > 0) {
    const { scheduleHydration } = await import("./hydration.ts");
    for (const [trigger, el, task] of deferred) {
      scheduleHydration(trigger, el, task);
    }
  }
  await Promise.all(immediate);
  return scheduled;
}
