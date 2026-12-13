import { isRecord } from "@kamski-js/core/internal";
import { renderKindOf, type PageMeta, type RouteModule } from "./manifest.ts";

export function assertRouteModuleDeclarations(
  pattern: string,
  mod: RouteModule & { prerender?: unknown; mode?: unknown },
): void {
  if (mod.prerender !== undefined || mod.mode !== undefined) {
    throw new Error(
      `page ${pattern} declares ${mod.mode === undefined ? "prerender" : "mode"}, which is no longer supported: declare render ("static", "server", or "client") and navigation ("document", "client", or "spa") instead`,
    );
  }
  assertRouteModuleKinds(pattern, mod);
  assertRenderNavigationValues(pattern, mod);
  const render = renderKindOf(mod);
  assertRenderCombinations(pattern, mod, render);
}

function assertRenderNavigationValues(pattern: string, mod: RouteModule): void {
  const declaredRender: unknown = mod.render,
    declaredNavigation: unknown = mod.navigation;
  if (
    declaredRender !== undefined &&
    declaredRender !== "static" &&
    declaredRender !== "server" &&
    declaredRender !== "client"
  ) {
    throw new TypeError(`page ${pattern} must declare render as "static", "server", or "client"`);
  }
  if (
    declaredNavigation !== undefined &&
    declaredNavigation !== "document" &&
    declaredNavigation !== "client" &&
    declaredNavigation !== "spa"
  ) {
    throw new TypeError(
      `page ${pattern} must declare navigation as "document", "client", or "spa"`,
    );
  }
}

function assertRenderCombinations(
  pattern: string,
  mod: RouteModule,
  render: ReturnType<typeof renderKindOf>,
): void {
  if ((pattern === "/404" || pattern === "/500") && render !== "static") {
    throw new Error(
      `page ${pattern} must not declare render "${render}": error pages are always rendered through the static path`,
    );
  }
  if (mod.load !== undefined && mod.render === undefined) {
    throw new Error(
      `page ${pattern} has a load function but no render declaration: declare render ("static", "server", or "client") so it is explicit where load runs`,
    );
  }
  if (render === "client" && mod.navigation === "client") {
    throw new Error(
      `page ${pattern} renders in the browser and declares navigation "client": client navigation swaps server-rendered HTML, so a browser-rendered page declares navigation "spa" or "document"`,
    );
  }
  if (render !== "client" && mod.navigation === "spa") {
    throw new Error(
      `page ${pattern} declares navigation "spa" but renders ${render === "static" ? "at build time" : "on the server"}: SPA routing renders the page in the browser, so it pairs with render "client"`,
    );
  }
  assertRenderOnlyDeclarations(pattern, mod, render);
}

function assertRenderOnlyDeclarations(
  pattern: string,
  mod: RouteModule,
  render: ReturnType<typeof renderKindOf>,
): void {
  if (render !== "static" && mod.getStaticPaths !== undefined) {
    throw new Error(
      `page ${pattern} exports getStaticPaths but declares render "${render}": getStaticPaths only applies to pages rendered at build time`,
    );
  }
  if (render !== "server" && mod.cache !== undefined) {
    throw new Error(
      `page ${pattern} declares cache but does not render on the server: cache only applies to server-rendered pages`,
    );
  }
  if (render !== "server" && mod.streaming !== undefined) {
    throw new Error(
      `page ${pattern} declares streaming but does not render on the server: streaming only applies to server-rendered pages`,
    );
  }
  if (render !== "client" && (mod.loading !== undefined || mod.error !== undefined)) {
    throw new Error(
      `page ${pattern} declares ${mod.loading === undefined ? "error" : "loading"} but does not render in the browser: loading and error components only apply to browser-rendered pages`,
    );
  }
}

function assertObjectField(pattern: string, name: string, value: unknown): void {
  if (value !== undefined && !isRecord(value)) {
    throw new TypeError(`page ${pattern} must declare ${name} as an object`);
  }
}

export function assertPageMeta(value: unknown, context: string, suffix = ""): PageMeta {
  if (!isRecord(value)) {
    throw new TypeError(`${context} meta must be an object${suffix}`);
  }
  const meta: PageMeta = {};
  for (const [key, field] of Object.entries(value)) {
    if (key !== "description" && key !== "image") {
      throw new TypeError(`${context} unknown meta field "${key}"${suffix}`);
    }
    if (field !== undefined && typeof field !== "string") {
      throw new TypeError(`${context} meta.${key} must be a string${suffix}`);
    }
    if (field !== undefined && key === "description") {
      meta.description = field;
    } else if (field !== undefined) {
      meta.image = field;
    }
  }
  return meta;
}

function assertRouteModuleKinds(pattern: string, mod: RouteModule): void {
  if (typeof mod.default !== "function") {
    throw new TypeError(`page ${pattern} must default-export a component function`);
  }
  if (mod.load !== undefined && typeof mod.load !== "function") {
    throw new TypeError(`page ${pattern} must export load as a function`);
  }
  if (mod.getStaticPaths !== undefined && typeof mod.getStaticPaths !== "function") {
    throw new TypeError(`page ${pattern} must export getStaticPaths as a function`);
  }
  if (mod.loading !== undefined && typeof mod.loading !== "function") {
    throw new TypeError(`page ${pattern} must declare loading as a component function`);
  }
  if (mod.error !== undefined && typeof mod.error !== "function") {
    throw new TypeError(`page ${pattern} must declare error as a component function`);
  }
  if (mod.streaming !== undefined && typeof mod.streaming !== "boolean") {
    throw new TypeError(`page ${pattern} must declare streaming as a boolean`);
  }
  if (mod.title !== undefined && typeof mod.title !== "string" && typeof mod.title !== "function") {
    throw new TypeError(`page ${pattern} must declare title as a string or a function of props`);
  }
  const meta: unknown = mod.meta;
  if (meta !== undefined && typeof meta !== "function") {
    assertPageMeta(meta, `page ${pattern}:`);
  }
  assertObjectField(pattern, "data", mod.data);
  assertObjectField(pattern, "cache", mod.cache);
}
