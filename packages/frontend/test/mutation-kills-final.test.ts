import { h } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { backendSource } from "../src/build/generated-sources.ts";
import { serverEntrySource } from "../src/build/server-entry.ts";
import { defineIsland } from "../src/render/island.ts";
import { renderPage } from "../src/render/render.ts";
import {
  ApiError,
  createApiClient,
  type ApiFetch,
  type ApiRequestInput,
  type ApiRouteData,
} from "../src/client/api-client.ts";

describe("serverEntrySource without feed files", () => {
  it("emits no feed wiring when feedsFiles is omitted", () => {
    const source = serverEntrySource({
      appFile: null,
      backendDispatch: null,
      backendIndex: null,
      backendRouteTable: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      imagesManifestFile: "/app/.kamski/images.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [{ file: "/app/routes/index.tsx", pattern: "/" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).not.toContain("Stryker was here!");
    expect(source).not.toContain("assertFeedDefinition");
  });
});

function Counter(props: { initial: number }) {
  return h("button", { type: "button" }, `count ${props.initial}`);
}

const CounterIsland = defineIsland(Counter, { trigger: "load" });

describe("renderPage islands without children", () => {
  it("adds no placeholder content inside an island that has no children", () => {
    const islandInfo = new Map<object, { name: string; src: string }>([
      [CounterIsland.definition, { name: "Counter", src: "/assets/islands/Counter.js" }],
    ]);
    const page = renderPage(h("main", null, h(CounterIsland, { initial: 5 })), { islandInfo });
    expect(page.bodyHtml).toContain("</button></kamski-island>");
    expect(page.bodyHtml).not.toContain("Stryker was here!");
  });
});

describe("backendSource without an OpenAPI document", () => {
  it("still exports a null openApiDocument when endpoints exist", () => {
    const source = backendSource({
      endpointsFiles: ["/app/endpoints/health.ts"],
      openapi: null,
      pages: [{ pattern: "/" }],
    }).join("\n");
    expect(source).toContain(
      "export const openApiDocument: Record<string, unknown> | null = null;",
    );
  });
});

const routes: ApiRouteData[] = [{ key: "GET /api/health", method: "GET", path: "/api/health" }];

interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
}

const nullBodyFetch: ApiFetch = async () => {
  await Promise.resolve();
  return new Response("null", { status: 400 });
};

describe("createApiClient error handling", () => {
  it("rejects with an ApiError when a 400 response has a null body", async () => {
    const client = createApiClient(routes, { fetch: nullBodyFetch }) as unknown as LooseClient;
    const error: unknown = await client.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(TypeError);
    expect((error as ApiError).status).toBe(400);
  });
});
