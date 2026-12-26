import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineRequirement } from "@kamski-js/backend";
import {
  definePasskeyEndpoints,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from "./index.ts";
import { createMemoryAuthStateStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { base64UrlEncode } from "./auth-state.ts";
import { manager, type SessionData } from "./session.test-helpers.ts";
import {
  assertion,
  makeAuthenticator,
  policy,
  registration,
  type Ctx,
} from "./passkey.test-helpers.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

describe("passkey verification", () => {
  it("registers and authenticates an ES256 credential", async () => {
    const auth = await makeAuthenticator(),
      credential = await verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: await registration(auth, "challenge-1"),
      });
    expect(credential.id).toBe(base64UrlEncode(auth.credentialId));
    expect(credential.signCount).toBe(1);
    await expect(
      verifyPasskeyAssertion({
        challenge: "challenge-2",
        credential,
        policy,
        response: await assertion(auth, "challenge-2"),
      }),
    ).resolves.toEqual({ signCount: 2 });
  });

  it("rejects ceremony mismatches", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "challenge-1");
    await expect(
      verifyPasskeyRegistration({ challenge: "other", policy, response: good }),
    ).rejects.toThrow("challenge does not match");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy: { origins: ["https://other.example"], rpId: "app.example" },
        response: good,
      }),
    ).rejects.toThrow("origin");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy: { origins: policy.origins, rpId: "other.example" },
        response: good,
      }),
    ).rejects.toThrow("rpIdHash");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: await registration(auth, "challenge-1", 0x44),
      }),
    ).rejects.toThrow("user presence");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy: { ...policy, requireUserVerification: true },
        response: await registration(auth, "challenge-1", 0x41),
      }),
    ).rejects.toThrow("user verification");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: { ...good, id: "different" },
      }),
    ).rejects.toThrow("credential id does not match");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: { ...good, clientDataJSON: "!!!" },
      }),
    ).rejects.toThrow("base64url");
    const credential = await verifyPasskeyRegistration({
      challenge: "challenge-1",
      policy,
      response: good,
    });
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential,
        policy,
        response: { ...(await assertion(auth, "c", 1)), id: "x" },
      }),
    ).rejects.toThrow("does not match the stored");
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential,
        policy,
        response: await assertion(auth, "c", 1),
      }),
    ).rejects.toThrow("sign count did not increase");
    const tampered = await assertion(auth, "c", 3);
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential,
        policy,
        response: { ...tampered, signature: base64UrlEncode(new Uint8Array(64)) },
      }),
    ).rejects.toThrow("DER encoded ECDSA signature");
  });
});

describe("passkey endpoints", () => {
  it("rejects a challenge store without a scope declaration", () => {
    const { scope: _scope, ...undeclaredStore } = createMemoryAuthStateStore();
    expect(() =>
      definePasskeyEndpoints<
        Ctx,
        { id: string; name: string },
        SessionData,
        { name: string },
        { id: string; name: string }
      >({
        challengeStore: undeclaredStore as never,
        credentialById: async () => null,
        credentialsOf: async () => [],
        output: v.object({ name: v.string() }),
        policy,
        present: (principal) => ({ name: principal.name }),
        register: async () => {},
        requirement: defineRequirement("signed-in", () => ({
          ok: true as const,
          value: { id: "u-1", name: "Mina" },
        })),
        session: (principal) => ({ userId: principal.id }),
        sessions: manager(),
        user: (auth) => ({ displayName: auth.name, id: auth.id, name: auth.name }),
      }),
    ).toThrow("passkey endpoints challengeStore must be an auth state store");
  });

  it("registers a credential and signs in with it", async () => {
    const ctx: Ctx = { credentials: new Map(), failures: [] },
      requirement = defineRequirement("signed-in", () => ({
        ok: true as const,
        value: { id: "u-1", name: "Mina" },
      })),
      endpoints = definePasskeyEndpoints<
        Ctx,
        { id: string; name: string },
        SessionData,
        { name: string },
        { id: string; name: string }
      >({
        challengeStore: createMemoryAuthStateStore(),
        credentialById: async (id, context) => {
          const credential = context.credentials.get(id);
          return credential === undefined
            ? null
            : { credential, principal: { id: "u-1", name: "Mina" } };
        },
        credentialsOf: async (_userId, context) => [...context.credentials.values()],
        output: v.object({ name: v.string() }),
        policy,
        present: (principal) => ({ name: principal.name }),
        register: async (_auth, credential, context) => {
          context.credentials.set(credential.id, credential);
        },
        requirement,
        session: (principal) => ({ userId: principal.id }),
        sessions: manager(),
        user: (auth) => ({ displayName: auth.name, id: auth.id, name: auth.name }),
      }),
      handler = createDispatcher(
        [
          entryOf(endpoints.registerOptions),
          entryOf(endpoints.registerVerify),
          entryOf(endpoints.authenticateOptions),
          entryOf(endpoints.authenticateVerify),
        ],
        ctx,
      ),
      post = async (path: string, body: unknown): Promise<Response> =>
        handler(
          new Request(`http://localhost${path}`, {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        );
    const options = await post("/api/auth/passkey/register/options", {});
    expect(options.status).toBe(200);
    const optionsBody = (await options.json()) as { challenge: string; rp: { id: string } };
    expect(optionsBody.rp.id).toBe("app.example");
    const auth = await makeAuthenticator(),
      registered = await post("/api/auth/passkey/register/verify", {
        challenge: optionsBody.challenge,
        id: base64UrlEncode(auth.credentialId),
        response: await registration(auth, optionsBody.challenge),
      });
    expect(registered.status).toBe(200);
    const authOptions = await post("/api/auth/passkey/authenticate/options", {
      userId: "u-1",
    });
    const authOptionsBody = (await authOptions.json()) as {
      allowCredentials: { id: string }[];
      challenge: string;
    };
    expect(authOptionsBody.allowCredentials).toHaveLength(1);
    const verified = await post("/api/auth/passkey/authenticate/verify", {
      challenge: authOptionsBody.challenge,
      id: base64UrlEncode(auth.credentialId),
      response: await assertion(auth, authOptionsBody.challenge),
    });
    expect(verified.status).toBe(200);
    await expect(verified.clone().json()).resolves.toEqual({ name: "Mina" });
    expect(verified.headers.getSetCookie()).toHaveLength(2);
    const badChallenge = await post("/api/auth/passkey/authenticate/verify", {
      challenge: "unknown",
      id: base64UrlEncode(auth.credentialId),
      response: await assertion(auth, "unknown", 3),
    });
    expect(badChallenge.status).toBe(400);
  });
});

describe("passkey endpoint failures", () => {
  it("fails closed on bad challenges, credentials, and assertions", async () => {
    const ctx: Ctx = { credentials: new Map(), failures: [] },
      signCounts: number[] = [],
      requirement = defineRequirement("signed-in", () => ({
        ok: true as const,
        value: { id: "u-1", name: "Mina" },
      })),
      endpoints = definePasskeyEndpoints<
        Ctx,
        { id: string; name: string },
        SessionData,
        { name: string },
        { id: string; name: string }
      >({
        challengeStore: createMemoryAuthStateStore(),
        challengeTtlSeconds: 120,
        csrfRequirement: defineRequirement("csrf", () => ({ ok: true as const, value: true })),
        credentialById: async (id, context) => {
          const credential = context.credentials.get(id);
          return credential === undefined
            ? null
            : { credential, principal: { id: "u-1", name: "Mina" } };
        },
        credentialsOf: async () => [],
        excludeCredentialsOf: async (_auth, context) => [...context.credentials.values()],
        onSignCount: (_id, signCount) => {
          signCounts.push(signCount);
        },
        output: v.object({ name: v.string() }),
        policy: { ...policy, requireUserVerification: true },
        present: (principal) => ({ name: principal.name }),
        register: async (_auth, credential, context) => {
          context.credentials.set(credential.id, credential);
        },
        requirement,
        session: (principal) => ({ userId: principal.id }),
        sessions: manager(),
        user: (auth) => ({ displayName: auth.name, id: auth.id, name: auth.name }),
      }),
      handler = createDispatcher(
        [
          entryOf(endpoints.registerOptions),
          entryOf(endpoints.registerVerify),
          entryOf(endpoints.authenticateOptions),
          entryOf(endpoints.authenticateVerify),
        ],
        ctx,
      ),
      post = async (path: string, body: unknown): Promise<Response> =>
        handler(
          new Request(`http://localhost${path}`, {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        ),
      auth = await makeAuthenticator();
    const badRegister = await post("/api/auth/passkey/register/verify", {
      challenge: "unknown",
      id: base64UrlEncode(auth.credentialId),
      response: await registration(auth, "unknown"),
    });
    expect(badRegister.status).toBe(400);
    const options = (await (await post("/api/auth/passkey/register/options", {})).json()) as {
      challenge: string;
      userVerification?: string;
    };
    const invalidAttestation = await post("/api/auth/passkey/register/verify", {
      challenge: options.challenge,
      id: base64UrlEncode(auth.credentialId),
      response: {
        attestationObject: base64UrlEncode(new Uint8Array([1, 2, 3])),
        clientDataJSON: base64UrlEncode(new TextEncoder().encode("{}")),
      },
    });
    expect(invalidAttestation.status).toBe(400);
    const options2 = (await (await post("/api/auth/passkey/register/options", {})).json()) as {
      challenge: string;
    };
    await post("/api/auth/passkey/register/verify", {
      challenge: options2.challenge,
      id: base64UrlEncode(auth.credentialId),
      response: await registration(auth, options2.challenge),
    });
    const authOptions = (await (
      await post("/api/auth/passkey/authenticate/options", {})
    ).json()) as { challenge: string };
    const unknownCredential = await post("/api/auth/passkey/authenticate/verify", {
      challenge: authOptions.challenge,
      id: "unknown-credential",
      response: await assertion(auth, authOptions.challenge),
    });
    expect(unknownCredential.status).toBe(400);
    const authOptions2 = (await (
      await post("/api/auth/passkey/authenticate/options", {})
    ).json()) as { challenge: string };
    const badAssertion = await post("/api/auth/passkey/authenticate/verify", {
      challenge: authOptions2.challenge,
      id: base64UrlEncode(auth.credentialId),
      response: {
        ...(await assertion(auth, authOptions2.challenge)),
        signature: base64UrlEncode(new Uint8Array(64)),
      },
    });
    expect(badAssertion.status).toBe(400);
    const authOptions3 = (await (
      await post("/api/auth/passkey/authenticate/options", {})
    ).json()) as { challenge: string };
    const ok = await post("/api/auth/passkey/authenticate/verify", {
      challenge: authOptions3.challenge,
      id: base64UrlEncode(auth.credentialId),
      response: await assertion(auth, authOptions3.challenge),
    });
    expect(ok.status).toBe(200);
    expect(signCounts).toEqual([2]);
    expect(() =>
      definePasskeyEndpoints({
        challengeStore: createMemoryAuthStateStore(),
        challengeTtlSeconds: 10,
        credentialById: async () => null,
        credentialsOf: async () => [],
        output: v.object({ name: v.string() }),
        policy,
        present: () => ({ name: "x" }),
        register: async () => {},
        requirement,
        session: () => ({ userId: "u" }),
        sessions: manager(),
        user: () => ({ displayName: "x", id: "u", name: "x" }),
      }),
    ).toThrow("challengeTtlSeconds must be");
  });
});
