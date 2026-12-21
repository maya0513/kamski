import {
  handleQueueBatch,
  handleScheduled,
  type JobsDeclaration,
  type QueueBatchLike,
  type QueueBindingLike,
} from "@kamski-js/core";
import {
  clientIpFromHeaderValue,
  isRecord,
  jobQueueBindingOf,
  setClientIp,
} from "@kamski-js/core/internal";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { applyStaticHeaders } from "../routing/security-headers.ts";
import {
  createRuntimeApp,
  createRuntimeHandler,
  staticFileCandidates,
  type RuntimeAppOptions,
  type StaticResolver,
} from "../routing/runtime.ts";

export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: WorkerAssets;
  [binding: string]: unknown;
}

export type WorkerApp = RuntimeAppOptions;

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Worker {
  fetch(request: Request, env: WorkerEnv): Promise<Response>;
  queue(batch: QueueBatchLike, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<void>;
  scheduled(
    controller: { cron: string; scheduledTime: number },
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<void>;
}

const MAX_ASSET_CACHE_ENTRIES = 512;
const MAX_ASSET_CACHE_BYTES = 32 * 1024 * 1024;

interface AssetHit {
  assetPath: string;
  body: Uint8Array<ArrayBuffer>;
  headers: [string, string][];
  status: number;
}

function createAssetsResolver(
  assets: WorkerAssets | undefined,
  app: ReturnType<typeof createRuntimeApp>,
): StaticResolver {
  const cache = new Map<string, AssetHit | null>();
  let cacheBytes = 0;
  const respond = (pathname: string, hit: AssetHit | null): Response | null =>
    hit === null
      ? null
      : applyStaticHeaders({
          assetPath: hit.assetPath,
          csp: staticContentSecurityPolicy(app.config.csp),
          pathname,
          response: new Response(hit.body, { headers: hit.headers, status: hit.status }),
          rules: app.staticHeaderRules ?? [],
        });
  const store = (pathname: string, hit: AssetHit | null): void => {
    const bytes = hit?.body.byteLength ?? 0;
    if (bytes > MAX_ASSET_CACHE_BYTES) {
      return;
    }
    const previous = cache.get(pathname);
    if (previous !== undefined) {
      cacheBytes -= previous?.body.byteLength ?? 0;
      cache.delete(pathname);
    }
    while (cache.size >= MAX_ASSET_CACHE_ENTRIES || cacheBytes + bytes > MAX_ASSET_CACHE_BYTES) {
      const oldest = String(cache.keys().next().value),
        evicted = cache.get(oldest);
      cacheBytes -= evicted?.body.byteLength ?? 0;
      cache.delete(oldest);
    }
    cache.set(pathname, hit);
    cacheBytes += bytes;
  };
  return async (pathname: string, _request: Request): Promise<Response | null> => {
    if (assets === undefined || pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    const cached = cache.get(pathname);
    if (cached !== undefined) {
      cache.delete(pathname);
      cache.set(pathname, cached);
      return respond(pathname, cached);
    }
    const candidates = staticFileCandidates(pathname);
    for (const candidate of candidates) {
      const encoded = candidate
          .split("/")
          .map((part) => encodeURIComponent(part))
          .join("/"),
        assetUrl = new URL(`/${encoded}`, "https://assets.invalid"),
        response = await assets.fetch(new Request(assetUrl));
      if (response.status !== 404) {
        const declaredLength = Number(response.headers.get("content-length"));
        if (response.status !== 200 || declaredLength > MAX_ASSET_CACHE_BYTES) {
          return applyStaticHeaders({
            assetPath: candidate,
            csp: staticContentSecurityPolicy(app.config.csp),
            pathname,
            response,
            rules: app.staticHeaderRules ?? [],
          });
        }
        const hit: AssetHit = {
          assetPath: candidate,
          body: new Uint8Array(await response.arrayBuffer()),
          headers: [...response.headers],
          status: response.status,
        };
        store(pathname, hit);
        return respond(pathname, hit);
      }
    }
    store(pathname, null);
    return null;
  };
}

export function createWorker(app: WorkerApp): Worker {
  const cloudflare: Record<string, unknown> | undefined = app.config.cloudflare;
  if (cloudflare !== undefined && "crons" in cloudflare) {
    throw new Error(
      'cloudflare.crons is no longer declared in kamski.config.ts: declare each schedule once in defineJobs({ schedules: [{ cron, job, payload, timeZone: "UTC" }] }) and the build generates the Cloudflare cron triggers from those schedules',
    );
  }
  const missingIpEndpoints = (app.entry.endpointList ?? [])
    .filter((endpoint) => endpoint.rateLimitRejectsMissingIp === true)
    .map((endpoint) => endpoint.path);
  if (missingIpEndpoints.length > 0 && app.config.trustedClientIpHeader === undefined) {
    throw new Error(
      `endpoint(s) ${missingIpEndpoints.join(", ")} declare a rate limit with key "ip" and onMissingIp: "reject", but this worker has no client ip source: declare trustedClientIpHeader in kamski.config.ts naming the header the trusted edge sets, such as "cf-connecting-ip", or declare onMissingIp: "shared"`,
    );
  }
  const runtimeApp = createRuntimeApp(app);
  const handlers = new WeakMap<WorkerAssets, (request: Request) => Promise<Response>>(),
    noAssetsHandler = createRuntimeHandler(runtimeApp, createAssetsResolver(undefined, runtimeApp));
  const jobsOf = (): JobsDeclaration<never> => {
    const jobs = app.entry.jobs ?? null;
    if (jobs === null) {
      throw new Error(
        "this worker received a background trigger but the server declaration has no jobs: declare defineJobs in defineServer({ jobs })",
      );
    }
    return jobs as JobsDeclaration<never>;
  };
  const ctxOf = async (): Promise<never> => {
    if (app.entry.getCtx === undefined) {
      throw new Error("this worker entry cannot provide the app ctx for background jobs");
    }
    return (await app.entry.getCtx()) as never;
  };
  return {
    async queue(batch, env, ctx): Promise<void> {
      app.entry.bindEnv?.(env);
      const jobs = jobsOf(),
        deadLetterBinding = jobQueueBindingOf(jobs.queue)?.deadLetterBinding ?? null,
        work = handleQueueBatch({
          batch,
          ctx: ctxOf,
          deadLetter:
            deadLetterBinding === null
              ? null
              : ((env[deadLetterBinding] ?? null) as QueueBindingLike | null),
          jobs,
          onError: (error, body) => {
            if (isRecord(body) && typeof body.name === "string") {
              console.error(`queue job "${body.name}" failed`, error);
            } else {
              console.error("queue message failed", error);
            }
          },
        });
      ctx.waitUntil(work);
      await work;
    },
    async scheduled(controller, env, ctx): Promise<void> {
      app.entry.bindEnv?.(env);
      const work = handleScheduled({
        cron: controller.cron,
        ctx: ctxOf,
        jobs: jobsOf(),
        scheduledAt: new Date(controller.scheduledTime),
      });
      ctx.waitUntil(work);
      await work;
    },
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const trustedHeader = app.config.trustedClientIpHeader;
      if (trustedHeader !== undefined) {
        const ip = clientIpFromHeaderValue(request.headers.get(trustedHeader));
        if (ip !== undefined) {
          setClientIp(request, ip);
        }
      }
      app.entry.bindEnv?.(env);
      const assets = env.ASSETS;
      if (assets === undefined) {
        return noAssetsHandler(request);
      }
      let handler = handlers.get(assets);
      if (handler === undefined) {
        handler = createRuntimeHandler(runtimeApp, createAssetsResolver(assets, runtimeApp));
        handlers.set(assets, handler);
      }
      const response = await handler(request);
      return response;
    },
  };
}

export { createOgImageRenderer, type OgImageRenderer, type ResvgModule } from "../render/og-png.ts";
