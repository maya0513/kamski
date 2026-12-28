import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { discoveryEntrySource } from "./generated-sources.ts";
import type { ValidationMessages } from "./i18n-messages.ts";
import { isRecord } from "./shared.ts";
import {
  expectedClientSource,
  writeClientModule,
  type DiscoveryEndpoint,
} from "./client-module.ts";

export function assertDiscoveryModule(module: unknown): { endpointList: DiscoveryEndpoint[] } {
  if (!isRecord(module)) {
    throw new Error("kamski endpoint discovery must produce a module object");
  }
  if (!Array.isArray(module.endpointList)) {
    throw new TypeError("kamski endpoint discovery must produce an endpoint list");
  }
  for (const entry of module.endpointList) {
    if (!isDiscoveryEndpoint(entry)) {
      throw new Error(
        "kamski endpoint discovery entries must carry a file and an endpoint declaration",
      );
    }
  }
  return module as { endpointList: DiscoveryEndpoint[] };
}

function isHeaderRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    !Array.isArray(value) &&
    Object.values(value).every((header) => isRecord(header) && typeof header.required === "boolean")
  );
}

function isDiscoveryEndpoint(entry: unknown): entry is DiscoveryEndpoint {
  if (!isRecord(entry) || typeof entry.file !== "string") {
    return false;
  }
  if (entry.csrfCookieName !== null && typeof entry.csrfCookieName !== "string") {
    return false;
  }
  const { declaration } = entry;
  if (!isRecord(declaration)) {
    return false;
  }
  if (typeof declaration.method !== "string" || typeof declaration.path !== "string") {
    return false;
  }
  const { body } = declaration;
  if (
    !isRecord(body) ||
    (body.kind !== "json" && body.kind !== "multipart" && body.kind !== "none")
  ) {
    return false;
  }
  const { output } = declaration;
  if (!isRecord(output) || typeof output.kind !== "string") {
    return false;
  }
  if (
    !Array.isArray(declaration.errors) ||
    !declaration.errors.every((error) => isRecord(error) && typeof error.status === "number")
  ) {
    return false;
  }
  if (!isHeaderRecord(declaration.responseHeaders)) {
    return false;
  }
  if (
    declaration.cors !== null &&
    (!isRecord(declaration.cors) || typeof declaration.cors.credentials !== "boolean")
  ) {
    return false;
  }
  if (declaration.idempotency !== null && !isRecord(declaration.idempotency)) {
    return false;
  }
  if (declaration.webhook !== null && !isRecord(declaration.webhook)) {
    return false;
  }
  return true;
}

export type BuildBundle = (entry: string, outDir: string) => Promise<unknown>;

export async function discoverEndpoints(args: {
  buildBundle: BuildBundle;
  endpointsAbsDir: string;
  endpointsFiles: readonly string[];
  workDir: string;
}): Promise<DiscoveryEndpoint[]> {
  const outDir = join(args.workDir, "internal", "discovery");
  await mkdir(outDir, { recursive: true });
  const entry = join(outDir, "entry-discovery.ts");
  await writeFile(entry, discoveryEntrySource(args.endpointsFiles, args.endpointsAbsDir));
  await args.buildBundle(entry, outDir);
  const bundled = join(outDir, "entry-discovery.js");
  const module = (await import(
    `${pathToFileURL(bundled).href}?t=${Date.now()}-${Math.random()}`
  )) as unknown;
  return assertDiscoveryModule(module).endpointList;
}

export async function generateClientModuleEarly(args: {
  buildBundle: BuildBundle;
  endpointsAbsDir: string;
  endpointsFiles: readonly string[];
  validationMessages?: ValidationMessages | undefined;
  workDir: string;
}): Promise<DiscoveryEndpoint[]> {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const endpointList = await discoverEndpoints(args);
  await writeClientModule({
    endpointList,
    endpointsAbsDir: args.endpointsAbsDir,
    validationMessages: args.validationMessages,
    workDir: args.workDir,
  });
  return endpointList;
}

export async function checkClientFreshness(args: {
  buildBundle: BuildBundle;
  clientFile: string;
  endpointsAbsDir: string;
  endpointsFiles: readonly string[];
  validationMessages?: ValidationMessages | undefined;
  workDir: string;
}): Promise<{ fresh: boolean; message: string }> {
  if (args.endpointsFiles.length === 0) {
    if (existsSync(args.clientFile)) {
      return {
        fresh: false,
        message:
          "generated client is stale: the app declares no endpoints but a generated client exists",
      };
    }
    return {
      fresh: true,
      message: "generated client is fresh: the app declares no endpoints",
    };
  }
  const endpointList = await discoverEndpoints(args);
  const expected = expectedClientSource(
    endpointList,
    args.endpointsAbsDir,
    args.validationMessages,
  );
  let actual: string;
  try {
    actual = await readFile(args.clientFile, "utf8");
  } catch {
    return {
      fresh: false,
      message: `generated client is stale: ${args.clientFile} is missing; run kamski build`,
    };
  }
  if (actual !== expected) {
    return {
      fresh: false,
      message:
        "generated client is stale: it does not match the endpoint declarations; run kamski build",
    };
  }
  return { fresh: true, message: "generated client is fresh" };
}

export function clientFileOf(workDir: string): string {
  return join(dirname(workDir), "client.ts");
}
