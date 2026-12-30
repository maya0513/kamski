import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, defineRequirement } from "./index.ts";
import { declaredCsrfCookieName } from "./endpoints/declared-response.ts";
import { v } from "@kamski-js/validation";
import { manager } from "./session.test-helpers.ts";

describe("declaredCsrfCookieName", () => {
  it("reads the resolved cookie name from the csrf requirement declaration", () => {
    const sessions = manager({ hostPrefix: true }),
      sessionReq = sessions.sessionRequirement(),
      csrfReq = sessions.csrfRequirement(sessionReq);
    expect(csrfReq.kamskiCsrfCookieName).toBe("__Host-kamski_csrf");
    const ep = defineEndpoint(
      {
        auth: { requires: [sessionReq, csrfReq] },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/act",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    expect(declaredCsrfCookieName(ep)).toBe("__Host-kamski_csrf");
    const publicEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/open",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    expect(declaredCsrfCookieName(publicEp)).toBeNull();
    const sessionOnly = defineEndpoint(
      {
        auth: { requires: [sessionReq] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/me",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    expect(declaredCsrfCookieName(sessionOnly)).toBeNull();
  });

  it("finds the csrf requirement through requirement dependencies", () => {
    const sessions = manager({ csrfCookieName: "custom_csrf" }),
      sessionReq = sessions.sessionRequirement(),
      csrfReq = sessions.csrfRequirement(sessionReq),
      roleReq = defineRequirement("role", [csrfReq], async () => ({
        ok: true as const,
        value: true,
      }));
    const ep = defineEndpoint(
      {
        auth: { requires: [sessionReq, csrfReq, roleReq] },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/role-act",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    expect(declaredCsrfCookieName(ep)).toBe("custom_csrf");
  });

  it("rejects an endpoint whose csrf requirements name different cookies", () => {
    const first = manager({ csrfCookieName: "first_csrf" }),
      second = manager({ csrfCookieName: "second_csrf" }),
      firstSession = first.sessionRequirement(),
      secondSession = second.sessionRequirement(),
      ep = {
        access: {
          kind: "required",
          requires: [first.csrfRequirement(firstSession), second.csrfRequirement(secondSession)],
        },
        method: "POST",
        path: "/both",
      };
    expect(() => declaredCsrfCookieName(ep as never)).toThrow("different cookie names");
  });
});
