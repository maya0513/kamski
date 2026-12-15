import type {
  DispatchHooks,
  HealthDeclaration,
  JobsDeclaration,
  Lifecycle,
  SocketTransport,
} from "@kamski-js/core";
import type { FeedOutput } from "../feed.ts";
import type { KamskiConfig } from "../config.ts";
import type { ExpandedPath, PageMeta } from "../routing/manifest.ts";
import type { NavigationKind, PageDeclarationSummary } from "../routing/navigation.ts";
import type { RenderedPage } from "../render/render.ts";
import type { Middleware } from "../routing/middleware.ts";
import type { RuntimeRenderResult } from "../routing/runtime-result.ts";
import { parseTrigger } from "../render/island-trigger.ts";

export interface EndpointSummary {
  file: string;
  method: string;
  path: string;
}

export interface RenderedRoute {
  path: string;
  pattern: string;
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
  locale: string;
  navigation: NavigationKind;
  alternates?: { locale: string; path: string }[];
}

export type RenderAllItem = RenderedRoute | { path: string; skipped: true; note?: string };

export interface ServerEntryModule {
  pageDeclarations: Record<string, PageDeclarationSummary>;
  layoutDeclarations: Record<string, boolean>;
  renderAll(config: KamskiConfig): Promise<RenderAllItem[]>;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  executeBackend(request: Request): Promise<Response | null>;
  executeSocket?: ((request: Request, transport: SocketTransport) => Promise<boolean>) | undefined;
  getCtx?(): Promise<unknown>;
  renderFeeds(config: KamskiConfig): Promise<FeedOutput[]>;
  enumerateStaticPaths(config: KamskiConfig): Promise<Record<string, ExpandedPath[]>>;
  bindEnv?(env: unknown): void;
  invalidatePageCache?(tags: string[]): Promise<void>;
  endpointList: EndpointSummary[];
  features: { endpointCount: number; hasLoad: boolean };
  middleware: Middleware | null;
  hooks: DispatchHooks | null;
  health?: HealthDeclaration<never> | null;
  lifecycle?: Lifecycle | null;
  jobs?: JobsDeclaration<never> | null;
  openApiDocument: Record<string, unknown> | null;
  islandTriggers: Record<string, string>;
}

const SERVER_ENTRY_FUNCTIONS = [
  "renderAll",
  "renderRoute",
  "renderRuntimeRoute",
  "executeBackend",
  "renderFeeds",
  "enumerateStaticPaths",
] as const;

const SERVER_ENTRY_MEMBER_CHECKS: readonly {
  name: string;
  ok(value: unknown): boolean;
  message: string;
}[] = [
  {
    message: "kamski server entry bindEnv must be a function",
    name: "bindEnv",
    ok: (value) => value === undefined || typeof value === "function",
  },
  {
    message: "kamski server entry pageDeclarations must be an object",
    name: "pageDeclarations",
    ok: (value) => typeof value === "object" && value !== null,
  },
  {
    message: "kamski server entry layoutDeclarations must be an object",
    name: "layoutDeclarations",
    ok: (value) => typeof value === "object" && value !== null,
  },
  {
    message: "kamski server entry endpointList must be an array",
    name: "endpointList",
    ok: (value) => Array.isArray(value),
  },
  {
    message: "kamski server entry features must be an object",
    name: "features",
    ok: (value) => typeof value === "object" && value !== null,
  },
  {
    message: "kamski server entry middleware must be a function or null",
    name: "middleware",
    ok: (value) => value === null || typeof value === "function",
  },
  {
    message: "kamski server entry hooks must be an object or null",
    name: "hooks",
    ok: (value) => value === null || typeof value === "object",
  },
  {
    message: "kamski server entry health must be an object or null",
    name: "health",
    ok: (value) => value === undefined || value === null || typeof value === "object",
  },
  {
    message: "kamski server entry lifecycle must be an object or null",
    name: "lifecycle",
    ok: (value) => value === undefined || value === null || typeof value === "object",
  },
  {
    message: "kamski server entry jobs must be an object or null",
    name: "jobs",
    ok: (value) => value === undefined || value === null || typeof value === "object",
  },
  {
    message: "kamski server entry openApiDocument must be an object or null",
    name: "openApiDocument",
    ok: (value) => value === null || typeof value === "object",
  },
  {
    message: "kamski server entry islandTriggers must map island names to hydrate triggers",
    name: "islandTriggers",
    ok: isIslandTriggers,
  },
];

function isIslandTriggers(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return Object.values(value).every((trigger) => {
    if (typeof trigger !== "string") {
      return false;
    }
    try {
      parseTrigger(trigger);
      return true;
    } catch {
      return false;
    }
  });
}

export function assertServerEntryModule(value: unknown): ServerEntryModule {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("kamski server entry must be an object");
  }
  const entry = value as Record<string, unknown>;
  for (const name of SERVER_ENTRY_FUNCTIONS) {
    if (typeof entry[name] !== "function") {
      throw new TypeError(
        `kamski server entry is missing the ${name} function: the generated entry does not match this version of the framework`,
      );
    }
  }
  for (const check of SERVER_ENTRY_MEMBER_CHECKS) {
    if (!check.ok(entry[check.name])) {
      throw new TypeError(check.message);
    }
  }
  return value as ServerEntryModule;
}
