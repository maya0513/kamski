import { bench, group, run } from "mitata";
import { entryOf } from "./helpers.ts";
import { createMemoryCtx } from "../test/memory-ctx.ts";
import { dispatchRequest, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { defineEndpoint } from "../src/endpoints/endpoint.ts";
import { createSessionManager } from "../src/session.ts";
import { createMemorySessionStore } from "../src/session-store.ts";
import { v } from "../src/validation/composite.ts";

const manager = createSessionManager<{ name: string }>({
  secret: "bench-secret-bench-secret-bench-0123456789",
  store: createMemorySessionStore(),
});
const { session, setCookie } = await manager.createSession({ name: "Ada" });
const cookieHeader = (setCookie.split(";")[0] ?? "").trim();
const csrfToken = await manager.issueCsrfToken(session.id);

const sessionReq = manager.sessionRequirement();

const profile = defineEndpoint(
  {
    auth: { requires: [sessionReq] },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/profile",
  },
  (_input, _ctx, [found]) => ({ name: found.data.name }),
);

const update = defineEndpoint(
  {
    auth: { requires: [sessionReq, manager.csrfRequirement(sessionReq)] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/profile",
  },
  (input) => ({ name: input.body.name }),
);

const routes: RouteEntry[] = [entryOf(profile), entryOf(update)];
const ctx = createMemoryCtx();

const profileRequest = (): Request =>
  new Request("http://localhost/profile", {
    headers: { cookie: cookieHeader },
  });
const sharedProfileRequest = profileRequest();
const updateRequest = (origin?: string): Request =>
  new Request("http://localhost/profile", {
    body: JSON.stringify({ name: "Grace" }),
    headers: {
      "content-type": "application/json",
      cookie: cookieHeader,
      ...(origin === undefined ? {} : { origin }),
      "x-csrf-token": csrfToken,
    },
    method: "POST",
  });

const benchSecrets = [
  "a".repeat(48),
  "b".repeat(48),
  "c".repeat(48),
  "d".repeat(48),
  "e".repeat(48),
] as const;

async function managerWithKeys(keyCount: number) {
  const keyed = createSessionManager<{ name: string }>({
    previousSecrets: benchSecrets.slice(1, keyCount),
    secret: benchSecrets[0],
    store: createMemorySessionStore(),
  });
  const created = await keyed.createSession({ name: "Ada" });
  const cookie = (created.setCookie.split(";")[0] ?? "").trim();
  return {
    cookie,
    read: async (): Promise<void> => {
      await keyed.readSession(new Request("http://localhost/profile", { headers: { cookie } }));
    },
  };
}

const twoKeys = await managerWithKeys(2);
const fiveKeys = await managerWithKeys(5);

const sharedStore = createMemorySessionStore<{ name: string }>();
const oldestManager = createSessionManager<{ name: string }>({
  secret: benchSecrets[4],
  store: sharedStore,
});
const oldestCreated = await oldestManager.createSession({ name: "Ada" });
const oldestCookie = (oldestCreated.setCookie.split(";")[0] ?? "").trim();
const rotatedManager = createSessionManager<{ name: string }>({
  previousSecrets: benchSecrets.slice(1),
  secret: benchSecrets[0],
  store: sharedStore,
});

const unknownManager = createSessionManager<{ name: string }>({
  secret: "bench-secret-bench-secret-bench-0123456789",
  store: createMemorySessionStore(),
});
const unknownCreated = await unknownManager.createSession({ name: "Ghost" });
const unknownCookie = (unknownCreated.setCookie.split(";")[0] ?? "").trim();

const invalidCookies = Array.from(
  { length: 1024 },
  () => `kamski_session=${crypto.randomUUID()}.${"A".repeat(43)}`,
);
let invalidIndex = 0;

const manyCookies = [
  ...Array.from({ length: 50 }, (_, i) => `cookie-${i}=value-${i}`),
  cookieHeader,
].join("; ");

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
  bench("readSession (2 keys, current-key signature)", async () => {
    await twoKeys.read();
  });
  bench("readSession (5 keys, current-key signature)", async () => {
    await fiveKeys.read();
  });
  bench("readSession (5 keys, oldest-key signature)", async () => {
    await rotatedManager.readSession(
      new Request("http://localhost/profile", { headers: { cookie: oldestCookie } }),
    );
  });
  bench("readSession (unknown id, invalid signature, first sight each time)", async () => {
    const cookie = invalidCookies[invalidIndex % invalidCookies.length] ?? "";
    invalidIndex += 1;
    await manager.readSession(new Request("http://localhost/profile", { headers: { cookie } }));
  });
  bench("readSession (unknown id, valid signature, store miss)", async () => {
    await manager.readSession(
      new Request("http://localhost/profile", { headers: { cookie: unknownCookie } }),
    );
  });
  bench("readSession (50 cookies before the session cookie)", async () => {
    await manager.readSession(
      new Request("http://localhost/profile", { headers: { cookie: manyCookies } }),
    );
  });
  bench("dispatch POST /profile (session + csrf + origin)", async () => {
    await dispatchRequest(routes, updateRequest("http://localhost"), { ctx });
  });
});

await run();
