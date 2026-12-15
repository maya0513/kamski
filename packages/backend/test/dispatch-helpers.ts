import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  defineEndpoint,
  defineRoute,
  multipart,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

export function entryWith(ep: Endpoint, auth: string): RouteEntry {
  return defineRoute({
    auth,
    endpoint: ep,
    method: ep.method,
    path: ep.path,
    segments: ep.segments,
  });
}

export function entryOf(ep: Endpoint): RouteEntry {
  return entryWith(ep, ep.access.kind);
}

export function caller(
  routes: RouteEntry[],
  ctx: unknown,
): (path: string, init?: RequestInit) => Promise<Response> {
  const handler = createDispatcher(routes, ctx);
  return async (path: string, init?: RequestInit): Promise<Response> => {
    const response = await handler(new Request(`http://localhost${path}`, init));
    return response;
  };
}

export const okHandler = async (): Promise<{ ok: boolean }> => ({ ok: true });

export const echoEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/echo",
  },
  (input) => ({ text: input.body.text }),
);

const uploadBody = multipart(
  v.object({
    file: v.file({ maxSize: 100, types: ["text/plain"] }),
    title: v.string(),
  }),
);

export const uploadEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    method: "POST",
    output: v.object({
      content: v.string(),
      name: v.string(),
      size: v.number(),
      title: v.string(),
      type: v.string(),
    }),
    path: "/upload",
  },
  async (input) => ({
    content: await input.body.file.text(),
    name: input.body.file.name,
    size: input.body.file.size,
    title: input.body.title,
    type: input.body.file.type,
  }),
);

export const noBodyEndpoint = defineEndpoint(
  { auth: "public", method: "POST", output: v.object({ ok: v.boolean() }), path: "/nobody" },
  () => ({ ok: true }),
);

export const okOutput = v.object({ ok: v.boolean() });

export function epWith(handler: () => unknown, extra: Record<string, unknown> = {}): Endpoint {
  return defineEndpoint(
    { auth: "public", method: "GET", output: okOutput, path: "/x", ...extra } as never,
    handler as never,
  );
}
