import { bench, group, run } from "mitata";
import { createMemoryCtx } from "../test/memory-ctx.ts";
import { dispatchRequest, route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, type Endpoint } from "../src/endpoints/endpoint.ts";
import { createSessionManager } from "../src/session.ts";
import { createMemorySessionStore } from "../src/session-store.ts";
import { v } from "../src/validation/composite.ts";

const manager = createSessionManager<{ name: string }>({
  secret: "bench-secret-bench-secret-bench",
  store: createMemorySessionStore(),
});
const { session, setCookie } = await manager.createSession({ name: "Ada" });
const cookieHeader = (setCookie.split(";")[0] ?? "").trim();
const csrfToken = await manager.issueCsrfToken(session.id);

const sessionReq = manager.sessionRequirement();

const profile = endpoint(
  {
    auth: { requires: [sessionReq] },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/profile",
  },
  (_input, _ctx, [found]) => ({ name: found.data.name }),
);

const update = endpoint(
  {
    auth: { requires: [sessionReq, manager.csrfRequirement(sessionReq)] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/profile",
  },
  (input) => ({ name: input.body.name }),
);

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
const routes: RouteEntry[] = [entryOf(profile), entryOf(update)];
const ctx = createMemoryCtx();

const profileRequest = (): Request =>
  new Request("http://localhost/profile", {
    headers: { cookie: cookieHeader },
  });
const sharedProfileRequest = profileRequest();
const updateRequest = (): Request =>
  new Request("http://localhost/profile", {
    body: JSON.stringify({ name: "Grace" }),
    headers: {
      "content-type": "application/json",
      cookie: cookieHeader,
      "x-csrf-token": csrfToken,
    },
    method: "POST",
  });

group("session", () => {
  bench("readSession (fresh request, verify + store get)", async () => {
    await manager.readSession(profileRequest());
  });
  bench("readSession (same request again, verified-id memo)", async () => {
    await manager.readSession(sharedProfileRequest);
  });
  bench("dispatch GET /profile (session requirement)", async () => {
    await dispatchRequest(routes, profileRequest(), { ctx });
  });
  bench("dispatch POST /profile (session + csrf requirements)", async () => {
    await dispatchRequest(routes, updateRequest(), { ctx });
  });
});

await run();
