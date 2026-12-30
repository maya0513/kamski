import { isRecord } from "../config-helpers.ts";
import { parseTrigger } from "../render/island-trigger.ts";
import type { KamskiConfig } from "../config.ts";
import type { ExpandedPath } from "../routing/manifest.ts";
import type { PageDeclarationSummary } from "../routing/navigation.ts";
import type { RuntimeEntry } from "../routing/runtime.ts";
import type { FeedOutput } from "../feed.ts";
import type { RenderAllItem, RuntimeResult } from "../routing/runtime-result.ts";

export interface EndpointSummary {
  file: string;
  method: string;
  path: string;
  rateLimitRejectsMissingIp?: boolean | undefined;
  transport?: readonly string[] | undefined;
}

export interface ServerEntryModule extends RuntimeEntry {
  endpointList: readonly EndpointSummary[];
  enumerateStaticPaths(config: KamskiConfig): Promise<Record<string, ExpandedPath[]>>;
  features: { endpointCount: number; hasLoad: boolean };
  hooks: RuntimeEntry["hooks"];
  islandTriggers: Record<string, string>;
  layoutDeclarations: Record<string, boolean>;
  openApiDocument: Record<string, unknown> | null;
  pageDeclarations: Record<string, PageDeclarationSummary>;
  renderAll(config: KamskiConfig): Promise<RenderAllItem[]>;
  renderFeeds(config: KamskiConfig): Promise<FeedOutput[]>;
  renderRoute(
    pattern: string,
    pathname: string,
    params?: Record<string, string | string[]>,
    config?: KamskiConfig,
  ): Promise<RuntimeResult>;
}

const FUNCTIONS = [
  "renderAll",
  "renderRoute",
  "renderRuntimeRoute",
  "executeBackend",
  "renderFeeds",
  "enumerateStaticPaths",
] as const;

export function assertServerEntryModule(value: unknown): ServerEntryModule {
  if (!isRecord(value)) {
    throw new TypeError("kamski server entry must be an object");
  }
  for (const name of FUNCTIONS) {
    if (typeof value[name] !== "function") {
      throw new TypeError(
        `kamski server entry is missing the ${name} function: the generated entry does not match this version of the framework`,
      );
    }
  }
  if (value.bindEnv !== undefined && typeof value.bindEnv !== "function") {
    throw new TypeError("kamski server entry bindEnv must be a function");
  }
  for (const name of ["pageDeclarations", "layoutDeclarations", "features"] as const) {
    if (!isRecord(value[name])) {
      throw new TypeError(`kamski server entry ${name} must be an object`);
    }
  }
  if (!Array.isArray(value.endpointList)) {
    throw new TypeError("kamski server entry endpointList must be an array");
  }
  if (value.middleware !== null && typeof value.middleware !== "function") {
    throw new TypeError("kamski server entry middleware must be a function or null");
  }
  for (const name of ["hooks", "openApiDocument", "health", "lifecycle", "jobs"] as const) {
    const member = value[name];
    if (member !== undefined && member !== null && !isRecord(member)) {
      throw new TypeError(`kamski server entry ${name} must be an object or null`);
    }
  }
  if (value.hooks === undefined) {
    throw new TypeError("kamski server entry hooks must be an object or null");
  }
  const triggers = value.islandTriggers;
  if (
    !isRecord(triggers) ||
    Object.values(triggers).some((trigger) => {
      if (typeof trigger !== "string") {
        return true;
      }
      try {
        parseTrigger(trigger);
        return false;
      } catch {
        return true;
      }
    })
  ) {
    throw new TypeError(
      "kamski server entry islandTriggers must map island names to hydrate triggers",
    );
  }
  return value as unknown as ServerEntryModule;
}
