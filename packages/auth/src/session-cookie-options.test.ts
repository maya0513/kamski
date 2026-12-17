import { describe, expect, it } from "vite-plus/test";
import { cookiePair, manager, requestWithCookie } from "./session.test-helpers.ts";

describe("sameSite session cookie option", () => {
  it("applies Strict to the issued and cleared session and CSRF cookies", async () => {
    const sessions = manager({ sameSite: "Strict", secure: true }),
      { csrfSetCookie, session, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie.startsWith("kamski_session=")).toBe(true);
    expect(setCookie.endsWith("; Path=/; HttpOnly; SameSite=Strict; Secure")).toBe(true);
    expect(csrfSetCookie.startsWith("kamski_csrf=")).toBe(true);
    expect(csrfSetCookie.endsWith("; Path=/; SameSite=Strict; Secure")).toBe(true);
    const request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
    const cleared = await sessions.destroySessionById(session.id);
    expect(cleared.setCookie).toBe(
      "kamski_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure",
    );
    expect(cleared.csrfSetCookie).toBe("kamski_csrf=; Path=/; SameSite=Strict; Max-Age=0; Secure");
  });

  it("applies an explicitly declared Lax to both cookies", async () => {
    const sessions = manager({ sameSite: "Lax" }),
      { csrfSetCookie, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie).toContain("; SameSite=Lax;");
    expect(csrfSetCookie).toContain("; SameSite=Lax;");
  });

  it("rejects a sameSite value outside Lax and Strict", () => {
    expect(() => manager({ sameSite: "None" as never })).toThrow(
      'sameSite must be "Lax" or "Strict"',
    );
  });
});

describe("hostPrefix session cookie option", () => {
  it("prefixes the default session and CSRF cookie names", async () => {
    const sessions = manager({ hostPrefix: true }),
      { csrfSetCookie, session, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie.startsWith("__Host-kamski_session=")).toBe(true);
    expect(setCookie.endsWith("; Path=/; HttpOnly; SameSite=Lax; Secure")).toBe(true);
    expect(csrfSetCookie.startsWith("__Host-kamski_csrf=")).toBe(true);
    expect(csrfSetCookie.endsWith("; Path=/; SameSite=Lax; Secure")).toBe(true);
    expect(setCookie).not.toContain("Domain=");
    expect(csrfSetCookie).not.toContain("Domain=");
    expect(csrfSetCookie).not.toContain("HttpOnly");
    const request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
    const cleared = await sessions.destroySessionById(session.id);
    expect(cleared.setCookie).toBe(
      "__Host-kamski_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    );
    expect(cleared.csrfSetCookie).toBe(
      "__Host-kamski_csrf=; Path=/; SameSite=Lax; Max-Age=0; Secure",
    );
  });

  it("prefixes custom cookie names and composes with Strict", async () => {
    const sessions = manager({
        cookieName: "my_session",
        csrfCookieName: "my_csrf",
        hostPrefix: true,
        sameSite: "Strict",
      }),
      { csrfSetCookie, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie.startsWith("__Host-my_session=")).toBe(true);
    expect(setCookie).toContain("; SameSite=Strict;");
    expect(csrfSetCookie.startsWith("__Host-my_csrf=")).toBe(true);
    expect(csrfSetCookie).toContain("; SameSite=Strict;");
  });

  it("keeps the declared names when hostPrefix is false", async () => {
    const sessions = manager({ hostPrefix: false, secure: false }),
      { csrfSetCookie, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie.startsWith("kamski_session=")).toBe(true);
    expect(csrfSetCookie.startsWith("kamski_csrf=")).toBe(true);
    expect(setCookie).not.toContain("Secure");
    expect(csrfSetCookie).not.toContain("Secure");
  });

  it("rejects a hostPrefix value that is not a boolean", () => {
    expect(() => manager({ hostPrefix: "yes" as never })).toThrow("hostPrefix must be a boolean");
  });

  it("rejects hostPrefix combined with secure false", () => {
    expect(() => manager({ hostPrefix: true, secure: false })).toThrow(
      "__Host- and __Secure- cookie names require secure cookies",
    );
  });

  it("rejects names that already carry the prefix alongside hostPrefix", () => {
    expect(() => manager({ cookieName: "__Host-my_session", hostPrefix: true })).toThrow(
      "declare cookieName and csrfCookieName without it",
    );
    expect(() => manager({ csrfCookieName: "__host-my_csrf", hostPrefix: true })).toThrow(
      "declare cookieName and csrfCookieName without it",
    );
  });

  it("rejects prefixed names that resolve to the same cookie name", () => {
    expect(() => manager({ cookieName: "same", csrfCookieName: "same", hostPrefix: true })).toThrow(
      "session and CSRF cookie names must differ",
    );
  });
});

describe("prefixed cookie names declared directly", () => {
  it("uses directly declared __Host- names as spelled", async () => {
    const sessions = manager({
        cookieName: "__Host-my_session",
        csrfCookieName: "__host-my_csrf",
      }),
      { csrfSetCookie, session, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie.startsWith("__Host-my_session=")).toBe(true);
    expect(csrfSetCookie.startsWith("__host-my_csrf=")).toBe(true);
    const request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
  });

  it("rejects a directly declared __Host- session name with secure false", () => {
    expect(() => manager({ cookieName: "__Host-my_session", secure: false })).toThrow(
      "__Host- and __Secure- cookie names require secure cookies",
    );
  });

  it("rejects a directly declared __host- CSRF name with secure false", () => {
    expect(() => manager({ csrfCookieName: "__host-my_csrf", secure: false })).toThrow(
      "__Host- and __Secure- cookie names require secure cookies",
    );
  });

  it("rejects a directly declared __Secure- name with secure false", () => {
    expect(() => manager({ csrfCookieName: "__Secure-my_csrf", secure: false })).toThrow(
      "__Host- and __Secure- cookie names require secure cookies",
    );
  });

  it("rejects a prefixed name that is not an RFC 6265 token", () => {
    expect(() => manager({ cookieName: "__Host-bad name" })).toThrow(
      'cookie name "__Host-bad name" must be an RFC 6265 token',
    );
  });
});
