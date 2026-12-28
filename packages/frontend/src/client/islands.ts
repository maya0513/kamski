import { h, hydrate, render, type ComponentType } from "preact";
import { isRecord } from "../config-helpers.ts";
import { ImageContext, type ImageManifest } from "../render/image.ts";
import type { IslandInstance } from "../render/island.ts";
import { parseTrigger, type HydrateTrigger } from "../render/island-trigger.ts";
import { createSerializeError, deserialize, isSignalDeserializeError } from "../serializer.ts";
import { scheduleHydration } from "./hydration.ts";
import { importModuleBySrc, type ImportModule } from "./import-module.ts";

export interface MountIslandsOptions {
  imageManifest?: ImageManifest | undefined;
  importModule?: ImportModule | undefined;
  root?: ParentNode | undefined;
}

function parsePayloadText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new TypeError("kamski payload is not valid JSON", { cause: error });
  }
}

export function readPayload(root: ParentNode): IslandInstance[] {
  const script = root.querySelector("script[data-kamski-payload]");
  if (script === null) {
    return [];
  }
  const text = script.textContent.trim();
  if (text === "") {
    return [];
  }
  const parsed = parsePayloadText(text);
  if (!Array.isArray(parsed)) {
    throw new TypeError("kamski payload must be an array of island entries");
  }
  return parsed.map((entry, index) => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "number" ||
      typeof entry.name !== "string" ||
      typeof entry.props !== "string" ||
      typeof entry.src !== "string" ||
      typeof entry.trigger !== "string"
    ) {
      throw new TypeError(
        `kamski payload entry at index ${index} must carry id, name, props, src, and trigger`,
      );
    }
    return entry as unknown as IslandInstance;
  });
}

async function decodeProps(entry: IslandInstance): Promise<Record<string, unknown>> {
  const props = await deserializeProps(entry);
  if (!isRecord(props)) {
    throw new TypeError(`island props must be an object: ${entry.name}#${entry.id}`);
  }
  return props;
}

async function deserializeProps(entry: IslandInstance): Promise<unknown> {
  try {
    return deserialize(entry.props);
  } catch (error) {
    if (isSignalDeserializeError(error)) {
      const signals = await import("@preact/signals");
      return deserialize(entry.props, {
        createSignal: (inner) => signals.signal(inner),
      });
    }
    throw createSerializeError(
      `island props could not be deserialized: ${entry.name}#${entry.id}`,
      error,
    );
  }
}

interface MountOneArgs {
  element: Element;
  entry: IslandInstance;
  options: MountIslandsOptions;
  renderFresh: boolean;
}

async function mountOne(args: MountOneArgs): Promise<void> {
  const { element, entry, options, renderFresh } = args,
    props = await decodeProps(entry);
  if (
    options.importModule === undefined &&
    (!entry.src.startsWith("/") || entry.src.startsWith("//"))
  ) {
    throw new TypeError(`module src must be a same-origin path: ${entry.src}`);
  }
  const importModule = options.importModule ?? importModuleBySrc,
    mod: unknown = await importModule(entry.src),
    component = isRecord(mod) ? mod.default : undefined;
  if (component === undefined || component === null) {
    throw new Error(`island module ${entry.src} has no default export`);
  }
  if (typeof component !== "function" && typeof component !== "object") {
    throw new TypeError(`island module ${entry.src} default export is not a component`);
  }
  const marker = element.querySelector(":scope > kamski-children"),
    vnode = h(
      ImageContext.Provider,
      { value: options.imageManifest ?? null },
      h(component as ComponentType<Record<string, unknown>>, props),
    );
  if (marker !== null) {
    marker.remove();
  }
  if (renderFresh) {
    render(vnode, element);
  } else {
    hydrate(vnode, element);
  }
  if (marker !== null) {
    element.append(marker);
  }
}

interface IslandPlan {
  deferred: { element: Element; entry: IslandInstance; trigger: HydrateTrigger }[];
  error: Error | null;
  immediate: MountOneArgs[];
  mounted: number;
  options: MountIslandsOptions;
  root: ParentNode;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

function entryTrigger(plan: IslandPlan, entry: IslandInstance): HydrateTrigger | null {
  try {
    return parseTrigger(entry.trigger);
  } catch (error) {
    plan.error ??= new Error(
      `island ${entry.name}#${entry.id} has an invalid hydrate trigger: ${entry.trigger}`,
      { cause: error },
    );
    return null;
  }
}

function planEntry(plan: IslandPlan, entry: IslandInstance): void {
  const trigger = entryTrigger(plan, entry);
  if (trigger === null) {
    return;
  }
  if (trigger === "none") {
    return;
  }
  const element = plan.root.querySelector(`kamski-island[data-kamski-id="${entry.id}"]`);
  if (element === null) {
    plan.error ??= new Error(`island element not found: ${entry.name}#${entry.id}`);
    return;
  }
  plan.mounted += 1;
  if (trigger === "load" || trigger === "only") {
    plan.immediate.push({ element, entry, options: plan.options, renderFresh: trigger === "only" });
  } else {
    plan.deferred.push({ element, entry, trigger });
  }
}

async function mountImmediate(plan: IslandPlan, index: number): Promise<void> {
  const args = plan.immediate[index];
  if (args === undefined) {
    return;
  }
  try {
    await mountOne(args);
  } catch (error) {
    plan.error ??= asError(error);
  }
  await mountImmediate(plan, index + 1);
}

export async function mountIslands(options: MountIslandsOptions = {}): Promise<number> {
  const root = options.root ?? document,
    plan: IslandPlan = { deferred: [], error: null, immediate: [], mounted: 0, options, root };
  for (const entry of readPayload(root)) {
    planEntry(plan, entry);
  }
  for (const { element, entry, trigger } of plan.deferred) {
    scheduleHydration(trigger, element, () => {
      mountOne({ element, entry, options, renderFresh: false }).catch((error: unknown) => {
        console.error(`island hydration failed: ${entry.name}#${entry.id}`, error);
      });
    });
  }
  await mountImmediate(plan, 0);
  if (plan.error !== null) {
    throw plan.error;
  }
  return plan.mounted;
}
