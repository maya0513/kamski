import {
  handleQueueBatch,
  handleScheduled,
  type AnyJobsDeclaration,
  type QueueBatchLike,
  type QueueBindingLike,
} from "@kamski-js/core";
import { clientIpFromHeaderValue, markWorkersRuntime, setClientIp } from "@kamski-js/core/internal";
import { isRecord } from "../config-helpers.ts";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { createRuntimeApp, createRuntimeHandler } from "../routing/runtime.ts";
import { applyStaticHeaders } from "../routing/security-headers.ts";
import type { WorkerApp } from "./built-app.ts";
import { createStaticHitCache, type AssetHit } from "./static-cache.ts";
import { mimeTypeFor, staticFileCandidates } from "./static-file-names.ts";

export type { WorkerApp } from "./built-app.ts";
export { createOgImageRenderer } from "../render/og-png.ts";

export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: { fetch(request: Request): Promise<Response> } | undefined;
  JOBS_DLQ?: QueueBindingLike | undefined;
  [key: string]: unknown;
}

export interface Worker {
  fetch(
    request: Request,
    env: WorkerEnv,
    execution?: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<Response>;
  queue(
    batch: QueueBatchLike,
    env: WorkerEnv,
    execution: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void>;
  scheduled(
    event: { cron: string; scheduledTime: number },
    env: WorkerEnv,
    execution: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void>;
}

const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 512;

function assertWorkerConfig(app: WorkerApp): void {
  const cloudflare: unknown = app.config.cloudflare;
  if (isRecord(cloudflare) && cloudflare.crons !== undefined) {
    throw new Error(
      "cloudflare.crons is no longer declared in kamski config: declare schedules in defineJobs instead",
    );
  }
  const rejecting = (app.entry.endpointList ?? []).filter(
    (endpoint) => endpoint.rateLimitRejectsMissingIp === true,
  );
  if (rejecting.length > 0 && app.config.trustedClientIpHeader === undefined) {
    throw new Error(
      `endpoint(s) ${rejecting.map((endpoint) => endpoint.path).join(", ")} declare a rate limit with key "ip" and onMissingIp: "reject", but no trustedClientIpHeader is declared: declare trustedClientIpHeader in kamski config so the client ip can be read`,
    );
  }
}

export function createWorker(app: WorkerApp): Worker {
  markWorkersRuntime();
  assertWorkerConfig(app);
  const runtimeApp = createRuntimeApp({
      config: app.config,
      entry: app.entry,
      feedPaths: app.feedPaths,
      hasError: app.hasError,
      hasNotfound: app.hasNotfound,
      ogImageRenderer: app.ogImageRenderer,
      pages: app.pages,
      stylesheets: app.stylesheets,
    }),
    hitCache = createStaticHitCache<AssetHit>(MAX_CACHE_BYTES, MAX_CACHE_ENTRIES),
    misses: string[] = [];
  let currentEnv: WorkerEnv = {};

  async function resolveAsset(pathname: string, request: Request): Promise<Response | null> {
    const assets = currentEnv.ASSETS;
    if (assets === undefined || pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    const cached = hitCache.get(pathname);
    if (cached !== undefined && cached !== null) {
      hitCache.touch(pathname, cached);
      const { assetPath } = cached;
      return applyStaticHeaders({
        assetPath,
        csp: staticContentSecurityPolicy(app.config.csp),
        pathname,
        response: new Response(cached.body as BodyInit, {
          headers: { "content-type": mimeTypeFor(assetPath) },
        }),
        rules: app.staticHeaderRules ?? [],
      });
    }
    if (misses.includes(pathname)) {
      return null;
    }
    const { origin } = new URL(request.url);
    for (const candidate of staticFileCandidates(pathname)) {
      const response = await assets.fetch(new Request(`${origin}/${candidate}`));
      if (response.status !== 404) {
        if (!response.ok) {
          return response;
        }
        const declaredLength = Number(response.headers.get("content-length") ?? "0"),
          body = new Uint8Array(await response.arrayBuffer());
        if (declaredLength <= MAX_CACHE_BYTES) {
          hitCache.store(pathname, { assetPath: candidate, body });
        }
        return applyStaticHeaders({
          assetPath: candidate,
          csp: staticContentSecurityPolicy(app.config.csp),
          pathname,
          response: new Response(body as BodyInit, {
            headers: {
              "content-type": response.headers.get("content-type") ?? mimeTypeFor(candidate),
            },
          }),
          rules: app.staticHeaderRules ?? [],
        });
      }
    }
    misses.push(pathname);
    if (misses.length > MAX_CACHE_ENTRIES) {
      misses.shift();
    }
    return null;
  }

  const handler = createRuntimeHandler(runtimeApp, resolveAsset);

  function jobsOrThrow(): AnyJobsDeclaration {
    const { jobs } = app.entry;
    if (jobs === undefined || jobs === null) {
      throw new Error("this worker received a background event but declares no jobs");
    }
    return jobs;
  }

  function ctxOrThrow(): () => Promise<unknown> {
    const { getCtx } = app.entry;
    if (getCtx === undefined) {
      throw new Error("this worker cannot provide the app ctx for background jobs");
    }
    return getCtx;
  }

  return {
    async fetch(request, env, execution): Promise<Response> {
      currentEnv = env;
      app.entry.bindEnv?.(env, { production: true, runtime: "workers" });
      const header = app.config.trustedClientIpHeader;
      if (header !== undefined) {
        const ip = clientIpFromHeaderValue(request.headers.get(header));
        if (ip !== undefined) {
          setClientIp(request, ip);
        }
      }
      const response = await handler(request, execution);
      return response;
    },
    async queue(batch, env, execution): Promise<void> {
      app.entry.bindEnv?.(env, { production: true, runtime: "workers" });
      const jobs = jobsOrThrow(),
        ctx = ctxOrThrow(),
        promise = handleQueueBatch({
          batch,
          ctx,
          deadLetter: env.JOBS_DLQ ?? null,
          jobs,
          registerAfter: (afterPromise: Promise<void>): void => {
            execution.waitUntil(afterPromise);
          },
          onError: (error, body) => {
            const name = isRecord(body) && typeof body.name === "string" ? body.name : undefined;
            console.error(
              name === undefined ? "queue message failed" : `queue job "${name}" failed`,
              error,
            );
          },
        });
      execution.waitUntil(promise);
      await promise;
    },
    async scheduled(event, env, execution): Promise<void> {
      app.entry.bindEnv?.(env, { production: true, runtime: "workers" });
      const jobs = jobsOrThrow(),
        ctx = ctxOrThrow(),
        promise = handleScheduled({
          cron: event.cron,
          ctx,
          jobs,
          registerAfter: (afterPromise: Promise<void>): void => {
            execution.waitUntil(afterPromise);
          },
          scheduledAt: new Date(event.scheduledTime),
        });
      execution.waitUntil(promise);
      await promise;
    },
  };
}
