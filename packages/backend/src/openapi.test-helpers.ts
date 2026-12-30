import {
  defineEndpoint,
  generateOpenApi,
  defineRequirement,
  type Endpoint,
  type RouteEntry,
} from "./index.ts";
import type { SessionManager } from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { manager, type SessionData } from "./session.test-helpers.ts";

export interface Parameter {
  in: string;
  name: string;
  required: boolean;
  schema: unknown;
}

export interface ResponseDescription {
  content: Record<string, { schema: unknown }>;
  description: string;
  headers?: Record<string, { description?: string; required: boolean; schema: unknown }>;
}

export interface Operation {
  "x-kamski-rate-limits"?: {
    count: string;
    key: string;
    limit: number;
    onMissingIp?: string;
    windowSeconds: number;
  }[];
  parameters?: Parameter[];
  responses: Record<string, ResponseDescription>;
  security?: Record<string, string[]>[];
}

export interface Document {
  components?: {
    securitySchemes: Record<string, { in: string; name: string; type: string }>;
  };
  paths: Record<string, Record<string, Operation>>;
}

export function documentOf(routes: readonly RouteEntry[]): Document {
  return generateOpenApi(routes, { title: "T", version: "0" }) as unknown as Document;
}

export function operationOf(doc: Document, path: string, method: string): Operation {
  const operation = doc.paths[path]?.[method];
  if (operation === undefined) {
    throw new Error(`missing operation ${method} ${path}`);
  }
  return operation;
}

export interface App {
  health: Endpoint;
  routes: RouteEntry[];
  sessions: SessionManager<SessionData>;
}

export function makeApp(): App {
  const sessions = manager({ cookieName: "app_session" }),
    sessionReq = sessions.sessionRequirement(),
    csrfReq = sessions.csrfRequirement(sessionReq),
    customReq = defineRequirement<boolean, unknown>("custom", async () => ({
      ok: true as const,
      value: true,
    }));
  const health = defineEndpoint(
    { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/health" },
    async (): Promise<{ ok: boolean }> => ({ ok: true }),
  );
  const me = defineEndpoint(
    {
      auth: { requires: [sessionReq] },
      method: "GET",
      output: v.object({ userId: v.string() }),
      path: "/me",
    },
    async (_input, _ctx, [session]): Promise<{ userId: string }> => ({
      userId: session.data.userId,
    }),
  );
  const profile = defineEndpoint(
    {
      auth: { requires: [sessionReq, csrfReq] },
      input: { body: v.object({ name: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ name: v.string() }),
      path: "/profile",
    },
    async (input): Promise<{ name: string }> => ({ name: input.body.name }),
  );
  const echo = defineEndpoint(
    {
      auth: "public",
      input: { body: v.object({ text: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ echoed: v.string() }),
      path: "/echo",
    },
    async (input): Promise<{ echoed: string }> => ({ echoed: input.body.text }),
  );
  const boom = defineEndpoint(
    { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/boom" },
    async (): Promise<{ ok: boolean }> => {
      throw new Error("boom");
    },
  );
  const badOutput = defineEndpoint(
    { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/bad-output" },
    async (): Promise<{ ok: boolean }> => ({ ok: "yes" }) as unknown as { ok: boolean },
  );
  const custom = defineEndpoint(
    {
      auth: { requires: [customReq] },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/custom",
    },
    async (): Promise<{ ok: boolean }> => ({ ok: true }),
  );
  const routes = [health, me, profile, echo, boom, badOutput, custom].map((ep) => entryOf(ep));
  return { health, routes, sessions };
}
