import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "@kamski-js/stores";
import {
  cookieValue,
  createSigner,
  createVerifiedSessionId,
  SIGNATURE_LENGTH,
  timingSafeEqual,
} from "./session-cookies.ts";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

function fakeSignature(id: string): string {
  return `sig:session:${id}`.padEnd(43, "x").slice(0, 43);
}

describe("mutation security session validation", () => {
  it("rejects prefixed and suffixed session ids even with matching signatures", async () => {
    const uuid = "00000000-0000-4000-8000-000000000000";
    const verify = createVerifiedSessionId("sid", [
      async (payload) => `sig:${payload}`.padEnd(43, "x").slice(0, 43),
    ]);
    const good = new Request("http://localhost/", {
      headers: { cookie: `sid=${uuid}.${fakeSignature(uuid)}` },
    });
    expect(await verify(good)).toBe(uuid);
    const results = await Promise.all(
      [`x${uuid}`, `${uuid}x`, `1x.${uuid}`].map(async (id) =>
        verify(
          new Request("http://localhost/", {
            headers: { cookie: `sid=${id}.${fakeSignature(id)}` },
          }),
        ),
      ),
    );
    expect(results).toEqual([null, null, null]);
  });

  it("keeps signatures at the fixed length timingSafeEqual compares", async () => {
    const sign = createSigner("mutation-secret-mutation-secret-mutation-secret");
    const signature = await sign("session:abc");
    expect(signature).toHaveLength(SIGNATURE_LENGTH);
    expect(SIGNATURE_LENGTH).toBe(43);
    expect(timingSafeEqual(signature, signature)).toBe(true);
    expect(timingSafeEqual(signature.slice(0, 42), signature)).toBe(false);
    expect(timingSafeEqual(`${signature}x`, signature)).toBe(false);
    expect(timingSafeEqual("A".repeat(43), signature)).toBe(false);
    expect(timingSafeEqual("", signature)).toBe(false);
  });

  it("reads a single cookie without losing duplicate or empty semantics", () => {
    const request = new Request("http://localhost/", {
      headers: { cookie: "a=1; empty=; broken; b = two ; dup=1; dup=; c=x=y" },
    });
    expect(cookieValue(request, "a")).toBe("1");
    expect(cookieValue(request, "empty")).toBe("");
    expect(cookieValue(request, "b")).toBe("two");
    expect(cookieValue(request, "dup")).toBeUndefined();
    expect(cookieValue(request, "missing")).toBeUndefined();
    expect(cookieValue(new Request("http://localhost/"), "a")).toBeUndefined();
  });

  it("rejects cross-site csrf with exact error body", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const sessionReq = sessions.sessionRequirement();
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const pair = cookiePair(created.setCookie);
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const token = await sessions.issueCsrfToken(created.session.id);
    const result = await csrfReq.resolve(
      new Request("http://localhost/", {
        headers: { cookie: pair, "sec-fetch-site": "cross-site", "x-csrf-token": token },
        method: "POST",
      }),
      null,
      [session.value],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(403);
      expect(await result.response.json()).toEqual({ error: "csrf_failed" });
    }
  });

  it("waits for old session deletion during rotation", async () => {
    const store = createMemorySessionStore<{ userId: string }>();
    const originalDelete = store.delete.bind(store);
    let deleted = false;
    store.delete = async (id) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      await originalDelete(id);
      deleted = true;
    };
    const sessions = manager({ store });
    const created = await sessions.createSession({ userId: "a" });
    await sessions.rotateSession(requestWithCookie(cookiePair(created.setCookie)), {
      userId: "b",
    });
    expect(deleted).toBe(true);
    expect(await store.get(created.session.id)).toBeUndefined();
  });

  it("does not resurrect expired or missing sessions on update", async () => {
    const store = createMemorySessionStore<{ userId: string }>();
    const sessions = manager({ store });
    await sessions.updateSession("missing", { userId: "x" });
    expect(await store.get("missing")).toBeUndefined();
    await store.set("expired", { userId: "a" }, { ttlSeconds: -1 });
    await sessions.updateSession("expired", { userId: "b" });
    expect(await store.get("expired")).toBeUndefined();
  });
});
